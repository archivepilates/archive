import { logger } from "firebase-functions";
import { REGION } from "../config/constants";
import { onCall, onRequest } from "firebase-functions/v2/https";
import { onSchedule } from "firebase-functions/v2/scheduler";
import { onDocumentUpdated } from "firebase-functions/v2/firestore";
import type { PrivateLessonChartRecordDoc } from "../types/models";
import { onPrivateReportTransition } from "../alimtalk/privateReportDispatch";
import { approveAlimtalkBatchHandler } from "../alimtalk/approvalGate";
import {
  approveInstructorLessonAlimtalkBatchHandler,
  remindPendingInstructorLessonApprovals,
  sendApprovedInstructorLessonAlimtalks,
} from "../alimtalk/instructorLessonSampleApproval";
import { processAlimtalkQueue } from "../alimtalk/processAlimtalkQueue";
import { approveHoldingNoticeForOperator } from "../alimtalk/holdingNoticeRuntime";
import { operatorSendPricingInquiryAlimtalkHandler } from "../alimtalk/pricingInquiryAlimtalk";
import { operatorSendRecommendedMealProgramAlimtalkHandler } from "../mealPlan/recommendedMealAlimtalk";
import { operatorPublishRecommendedMealPlanHandler } from "../mealPlan/recommendedMealReportAlimtalk";
import { prepareLateVerifiedTicketNoticeApprovals, prepareLateVerifiedLongAbsenceApprovals, queueDailyAlimtalkCandidates, queueReservationOpenAlimtalkCandidates } from "../alimtalk/queueDailyAlimtalk";
import { sendDailyAlimtalkReport } from "../alimtalk/sendDailyAlimtalkReport";
import { syncAlimtalkTemplateStatuses } from "../alimtalk/templateStatus";
import { auditPreviousDayAlimtalkProviderLedgerAndNotify } from "../alimtalk/providerLedgerAudit";
import { inspectAlimtalkTargets } from "../alimtalk/targetValidation";
import { inspectMemberOperationProgress } from "../operations/memberOperationProgress";
import { notionToken } from "../config/secrets";
import {
  callableOptions,
  publicSolapiRequestOptions,
  publicLongRequestOptions,
  publicRequestOptions,
  scheduleOptions,
} from "../runtime/functionOptions";
import { requireManager, requireStaff } from "../security/authGuards";
import { AppError, toHttpsError } from "../utils/errors";
import { managePrivateReportEditionHandler } from "../alimtalk/privateReportEdition";

export const managePrivateReportEdition = onCall({ ...publicSolapiRequestOptions, timeoutSeconds: 60 }, async request => {
  try {
    return await managePrivateReportEditionHandler(request);
  } catch (error) {
    throw toHttpsError(error instanceof AppError ? error :
      new AppError("REPORT_REVIEW", "처리 결과를 확인할 수 없습니다. 다시 보내지 말고 발송 기록을 확인해 주세요."));
  }
});

const alimtalkQueueScheduleOptions = {
  ...scheduleOptions,
  secrets: [...scheduleOptions.secrets, notionToken],
};

const alimtalkBulkQueueScheduleOptions = {
  ...alimtalkQueueScheduleOptions,
  memory: "1GiB" as const,
};

const alimtalkQueueRequestOptions = {
  ...publicLongRequestOptions,
  secrets: [...publicLongRequestOptions.secrets, notionToken],
};

export const getAlimtalkTargetValidation = onCall({ region: REGION,
  invoker: "public", timeoutSeconds: 60, memory: "256MiB", maxInstances: 2, concurrency: 1 }, async request => {
  try {
    const staff = await requireStaff(request);
    requireManager(staff);
    return await inspectAlimtalkTargets(request.data?.candidateIds, staff.studioId);
  } catch (error) { throw toHttpsError(error); }
});

export const getMemberOperationProgress = onCall({ region: REGION,
  invoker: "public", timeoutSeconds: 30, memory: "256MiB", maxInstances: 2, concurrency: 1 }, async request => {
  try {
    const staff = await requireStaff(request);
    requireManager(staff);
    return await inspectMemberOperationProgress(request.data, staff.studioId);
  } catch (error) { throw toHttpsError(error); }
});

export const processApprovedPrivateReport = onDocumentUpdated({
  document: "privateLessonChartRecords/{recordId}", region: REGION,
  secrets: publicSolapiRequestOptions.secrets, retry: false,
  timeoutSeconds: 90, memory: "512MiB", maxInstances: 3,
}, async event => {
  if (!event.data) return;
  const result = await onPrivateReportTransition(event.params.recordId,
    event.data.before.data() as PrivateLessonChartRecordDoc, event.data.after.data() as PrivateLessonChartRecordDoc);
  if (result) logger.info("Private report dispatch", { status: result.status });
});

export const scheduledProcessAlimtalkQueue = onSchedule(
  {
    ...alimtalkQueueScheduleOptions,
    schedule: "every 10 minutes",
  },
  async () => {
    await processAlimtalkQueue({ scheduledReturning: true });
    try { await prepareLateVerifiedTicketNoticeApprovals(); }
    catch (err) { logger.warn("Late verified ticket notice approval unavailable", { code: err instanceof Error ? err.name : "unknown" }); }
    try { await prepareLateVerifiedLongAbsenceApprovals(); }
    catch (err) {
      logger.warn("Late long absence approval preparation unavailable", {
        code: err instanceof Error ? err.name : "unknown",
      });
    }
  },
);

export const scheduledQueueAndSendAlimtalkDaily = onSchedule(
  {
    ...alimtalkBulkQueueScheduleOptions,
    schedule: "30 11 * * *",
  },
  async () => {
    await syncAlimtalkTemplateStatusesSafely("scheduledQueueAndSendAlimtalkDaily");
    const queueSummary = await queueDailyAlimtalkCandidates();
    const processSummary = { processed: 0, sent: 0, failed: 0, deferred: 0 };
    for (let index = 0; index < 10; index += 1) {
      const result = await processAlimtalkQueue();
      processSummary.processed += result.processed;
      processSummary.sent += result.sent;
      processSummary.failed += result.failed;
      processSummary.deferred += result.deferred;
      if (!result.processed || result.processed === result.deferred) break;
    }
    try {
      await sendDailyAlimtalkReport({ queueSummary, processSummary });
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      logger.error("scheduledQueueAndSendAlimtalkDaily report failed", { message });
    }
  },
);

export const scheduledQueueAndSendReservationOpenAlimtalk = onSchedule(
  {
    ...alimtalkBulkQueueScheduleOptions,
    schedule: "30 12 * * 1",
  },
  async () => {
    await syncAlimtalkTemplateStatusesSafely("scheduledQueueAndSendReservationOpenAlimtalk");
    const queueSummary = await queueReservationOpenAlimtalkCandidates();
    const processSummary = { processed: 0, sent: 0, failed: 0, deferred: 0 };
    for (let index = 0; index < 10; index += 1) {
      const result = await processAlimtalkQueue();
      processSummary.processed += result.processed;
      processSummary.sent += result.sent;
      processSummary.failed += result.failed;
      processSummary.deferred += result.deferred;
      if (!result.processed || result.processed === result.deferred) break;
    }
    try {
      await sendDailyAlimtalkReport({ queueSummary, processSummary });
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      logger.error("scheduledQueueAndSendReservationOpenAlimtalk report failed", { message });
    }
  },
);

export const scheduledSyncAlimtalkTemplateStatuses = onSchedule(
  {
    ...scheduleOptions,
    schedule: "0 10 * * *",
  },
  async () => {
    await syncAlimtalkTemplateStatusesSafely("scheduledSyncAlimtalkTemplateStatuses");
  },
);

export const scheduledAuditAlimtalkProviderLedger = onSchedule(
  {
    ...scheduleOptions,
    schedule: "15 10 * * *",
  },
  async () => {
    await auditPreviousDayAlimtalkProviderLedgerAndNotify();
  },
);

export const scheduledCheckInstructorLessonSampleApproval = onSchedule(
  {
    ...alimtalkQueueScheduleOptions,
    schedule: "30 13 * * *",
  },
  async () => {
    const result = await remindPendingInstructorLessonApprovals();
    logger.info("scheduledCheckInstructorLessonSampleApproval complete", result);
  },
);

export const scheduledSendApprovedInstructorLessonAlimtalk = onSchedule(
  {
    ...alimtalkQueueScheduleOptions,
    schedule: "0 14 * * *",
  },
  async () => {
    const result = await sendApprovedInstructorLessonAlimtalks();
    logger.info("scheduledSendApprovedInstructorLessonAlimtalk complete", result);
  },
);

export const approveAlimtalkBatch = onRequest(alimtalkQueueRequestOptions, approveAlimtalkBatchHandler);
export const operatorApproveHoldingNotice = onCall(callableOptions, async request => {
  try {
    const staff = await requireStaff(request);
    requireManager(staff);
    return await approveHoldingNoticeForOperator({ candidateId: request.data?.candidateId,
      expectedSnapshot: request.data?.expectedSnapshot, reviewedByUid: request.auth!.uid, studioId: staff.studioId });
  } catch (error) {
    throw toHttpsError(error);
  }
});
export const approveInstructorLessonAlimtalkBatch = onRequest(
  publicRequestOptions,
  approveInstructorLessonAlimtalkBatchHandler,
);

export const operatorSendPricingInquiryAlimtalk = onCall(callableOptions, async (request) => {
  try {
    const staff = await requireStaff(request);
    requireManager(staff);
    return await operatorSendPricingInquiryAlimtalkHandler(request, staff);
  } catch (err) {
    throw toHttpsError(err);
  }
});

export const operatorSendRecommendedMealProgramAlimtalk = onCall(callableOptions, async (request) => {
  try {
    const staff = await requireStaff(request);
    requireManager(staff);
    return await operatorSendRecommendedMealProgramAlimtalkHandler(request, staff);
  } catch (err) {
    throw toHttpsError(err);
  }
});

export const operatorPublishRecommendedMealPlan = onCall(callableOptions, async (request) => {
  try {
    const staff = await requireStaff(request);
    requireManager(staff);
    return await operatorPublishRecommendedMealPlanHandler(request, staff);
  } catch (err) {
    throw toHttpsError(err);
  }
});

async function syncAlimtalkTemplateStatusesSafely(context: string): Promise<void> {
  try {
    await syncAlimtalkTemplateStatuses();
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    logger.error("Alimtalk template status sync failed; continuing scheduled job", { context, message });
  }
}
