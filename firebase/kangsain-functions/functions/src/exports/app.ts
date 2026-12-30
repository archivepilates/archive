import { coreCleaningChecklistHandler } from "../callable/coreCleaningChecklist";
import { onCall, onRequest } from "firebase-functions/v2/https";
import { memberInquiryApiHandler, memberInquiryStaffHandler } from "../memberInquiries/handlers";
import { createHelpQaTranscriptHandler } from "../memberInquiries/helpQaTranscript";
import { createHelpPublicChatHandler, helpPublicOpenAiApiKey } from "../memberInquiries/publicChatIntent";
import { operatorCaptureStudioMateReferralHandler, getStudioMateReferralDashboardHandler } from "../callable/studiomateReferral";
import { onDocumentCreated, onDocumentWritten } from "firebase-functions/v2/firestore";
import { climateHandler, lgThinQConnection } from "../climate/climateCallables";
import { getInstructorHomeHandler } from "../callable/getInstructorHome";
import { completeCoreFirstLoginHandler, getCoreAccessSessionHandler, getCoreInstructorWorkspaceHandler } from "../callable/coreInstructorAccess";
import { getCoreCommonSequencesHandler } from "../callable/coreCommonSequences";
import {
  getKioskParkingJobStatusHandler,
  lookupKioskCheckinHandler,
  submitKioskCheckinHandler,
} from "../callable/kioskCheckin";
import { getMemberMemoHistoryHandler } from "../callable/getMemberMemoHistory";
import { registerFcmTokenHandler } from "../callable/registerFcmToken";
import { searchMembersHandler } from "../callable/searchMembers";
import {
  adminIssueStaffTempCodeHandler,
  loginStaffWithPinHandler,
  setupStaffPinWithTempCodeHandler,
} from "../callable/staffPinAuth";
import { submitBookingAttendanceHandler } from "../callable/submitBookingAttendance";
import { submitMemberMemoHandler } from "../callable/submitMemberMemo";
import { REGION } from "../config/constants";
import { googleDwdServiceAccountJson, notionToken, privateSurveyWebhookSecret } from "../config/secrets";
import {
  iparkingAccountPoolJson,
  iparkingLoginId,
  iparkingLoginPassword,
  iparkingSubLoginId,
  iparkingSubLoginPassword,
} from "../parking/iparkingClient";
import {
  getParkingDashboardHandler,
  registerParkingVehicleHandler,
  removeParkingVehicleHandler,
  runParkingAutoApplyNowHandler,
} from "../parking/parkingOperations";
import {
  getInstructorLessonRegistrationDashboardHandler,
  operatorCreateInstructorLessonRegistrationHandler,
  operatorQueueInstructorLessonCancellationHandler,
} from "../instructorLessonRegistration/instructorLessonRegistration";
import {
  confirmInstructorLessonBookingAndQueueAlimtalkHandler,
  queueInstructorLessonConfirmationOnTicketVerifiedHandler,
} from "../instructorLessonRegistration/instructorLessonConfirmation";
import { recommendedMealSurveyApiHandler } from "../mealPlan/recommendedMealSurvey";
import { instructorObservationSurveyApiHandler } from "../onboarding/instructorObservationSurvey";
import { instructorLessonCalendarApiHandler } from "../instructorLessonRegistration/instructorLessonCalendar";
import { createInstructorWaitlistApi } from "../instructorLessonRegistration/instructorLessonWaitlistPublic";
import { db } from "../config/firebase";
import {
  generateRecommendedMealProgramDraftForSubmittedResponse,
  generateRecommendedMealProgramDraftHandler,
  getRecommendedMealProgramReviewHandler,
  recommendedMealPlanApiHandler,
  saveRecommendedMealProgramDraftHandler,
} from "../mealPlan/recommendedMealProgram";
import { processParkingDiscountJobSnapshot } from "../parking/processParkingDiscountJob";
import { instructorLessonParkingPreRegistrationApiHandler } from "../parking/instructorLessonParkingPreRegistration";
import {
  callableOptions,
  publicRequestOptions,
} from "../runtime/functionOptions";
import {
  getRefundMemberTicketsHandler,
  previewRefundHandler,
  queueRefundStudioMateSmsHandler,
  sendRefundAgreementHandler,
} from "../refund/refundOperations";
import { requireManager, requireStaff } from "../security/authGuards";
import {
  adjustInstructorEvaluationEssayScoreHandler,
  getInstructorEvaluationQuizHandler,
  instructorApplicantEvaluationApiHandler,
  submitInstructorEvaluationQuizHandler,
} from "../staffEvaluation/instructorEvaluationQuiz";
import { AppError, toHttpsError } from "../utils/errors";
import { getVideoWatchDashboardHandler, videoWatchEventApiHandler } from "../videoAnalytics/videoWatchAnalytics";

const secretlessCallableOptions = { ...callableOptions, secrets: [] };

export const memberInquiryApi = onRequest({ ...publicRequestOptions, maxInstances: 2, concurrency: 10 }, memberInquiryApiHandler);
export const helpPublicChatIntent = onRequest({
  region: REGION, invoker: "public", secrets: [helpPublicOpenAiApiKey],
  minInstances: 0, maxInstances: 1, concurrency: 4, timeoutSeconds: 12, memory: "256MiB",
}, createHelpPublicChatHandler());
export const helpQaTranscript = onRequest({
  region: REGION, invoker: "public", minInstances: 0, maxInstances: 1,
  concurrency: 8, timeoutSeconds: 12, memory: "256MiB",
}, createHelpQaTranscriptHandler());
export const memberInquiryStaff = onCall(secretlessCallableOptions, async request => {
  try { return await memberInquiryStaffHandler(request); } catch (error) { throw toHttpsError(error); }
});

const climateOptions = {
  region: REGION, invoker: "public" as const, secrets: [lgThinQConnection],
  timeoutSeconds: 90, memory: "256MiB" as const, maxInstances: 2, concurrency: 8,
};
export const getCoreAirConditioners = onCall(climateOptions, request => climateHandler(request, "dashboard"));
export const operatorControlCoreAirConditioner = onCall(climateOptions, request => climateHandler(request, "control"));
export const operatorReconcileCoreAirConditioner = onCall(climateOptions, request => climateHandler(request, "reconcile"));

export const coreCleaningChecklist = onCall(secretlessCallableOptions, async request => {
  try { return await coreCleaningChecklistHandler(request); } catch (err) { throw toHttpsError(err); }
});
export const getCoreAccessSession = onCall(secretlessCallableOptions, async request => {
  try { return await getCoreAccessSessionHandler(request); } catch (err) { throw toHttpsError(err); }
});
export const operatorCaptureStudioMateReferral = onCall(secretlessCallableOptions, async request => {
  try { return await operatorCaptureStudioMateReferralHandler(request); } catch (err) { throw toHttpsError(err); }
});
export const getStudioMateReferralDashboard = onCall(secretlessCallableOptions, async request => {
  try { return await getStudioMateReferralDashboardHandler(request); } catch (err) { throw toHttpsError(err); }
});
export const completeCoreFirstLogin = onCall({
  ...secretlessCallableOptions,
  serviceAccount: "archive-core-auth@archive-pilates.iam.gserviceaccount.com",
}, async request => {
  try { return await completeCoreFirstLoginHandler(request); } catch (err) { throw toHttpsError(err); }
});
export const getCoreInstructorWorkspace = onCall(secretlessCallableOptions, async request => {
  try { return await getCoreInstructorWorkspaceHandler(request); } catch (err) { throw toHttpsError(err); }
});
export const getCoreCommonSequences = onCall(secretlessCallableOptions, async request => {
  try { return await getCoreCommonSequencesHandler(request); }
  catch (err) { throw toHttpsError(err instanceof AppError ? err : new Error("공통 시퀀스를 불러오지 못했습니다.")); }
});

const parkingDiscountJobOptions = {
  region: REGION,
  document: "parkingDiscountJobs/{jobId}",
  secrets: [
    googleDwdServiceAccountJson,
    iparkingAccountPoolJson,
    iparkingLoginId,
    iparkingLoginPassword,
    iparkingSubLoginId,
    iparkingSubLoginPassword,
  ],
  timeoutSeconds: 60,
  memory: "256MiB" as const,
};

const instructorLessonParkingRequestOptions = {
  ...publicRequestOptions,
  secrets: [privateSurveyWebhookSecret],
};

const videoWatchRequestOptions = {
  ...publicRequestOptions,
  maxInstances: 3,
};

export const getInstructorHome = onCall(secretlessCallableOptions, async (request) => {
  try {
    return await getInstructorHomeHandler(request);
  } catch (err) {
    throw toHttpsError(err);
  }
});

export const loginStaffWithPin = onCall(secretlessCallableOptions, async (request) => {
  try {
    return await loginStaffWithPinHandler(request);
  } catch (err) {
    throw toHttpsError(err);
  }
});

export const setupStaffPinWithTempCode = onCall(secretlessCallableOptions, async (request) => {
  try {
    return await setupStaffPinWithTempCodeHandler(request);
  } catch (err) {
    throw toHttpsError(err);
  }
});

export const submitBookingAttendance = onCall(secretlessCallableOptions, async (request) => {
  try {
    return await submitBookingAttendanceHandler(request);
  } catch (err) {
    throw toHttpsError(err);
  }
});

export const submitMemberMemo = onCall(secretlessCallableOptions, async (request) => {
  try {
    return await submitMemberMemoHandler(request);
  } catch (err) {
    throw toHttpsError(err);
  }
});

export const getMemberMemoHistory = onCall(secretlessCallableOptions, async (request) => {
  try {
    return await getMemberMemoHistoryHandler(request);
  } catch (err) {
    throw toHttpsError(err);
  }
});

export const searchMembers = onCall(secretlessCallableOptions, async (request) => {
  try {
    return await searchMembersHandler(request);
  } catch (err) {
    throw toHttpsError(err);
  }
});

export const lookupKioskCheckin = onCall(secretlessCallableOptions, async (request) => {
  try {
    return await lookupKioskCheckinHandler(request);
  } catch (err) {
    throw toHttpsError(err);
  }
});

export const submitKioskCheckin = onCall(secretlessCallableOptions, async (request) => {
  try {
    return await submitKioskCheckinHandler(request);
  } catch (err) {
    throw toHttpsError(err);
  }
});

export const getKioskParkingJobStatus = onCall(secretlessCallableOptions, async (request) => {
  try {
    return await getKioskParkingJobStatusHandler(request);
  } catch (err) {
    throw toHttpsError(err);
  }
});

export const registerParkingVehicle = onCall(secretlessCallableOptions, async (request) => {
  try {
    return await registerParkingVehicleHandler(request);
  } catch (err) {
    throw toHttpsError(err);
  }
});

export const getParkingDashboard = onCall(secretlessCallableOptions, async (request) => {
  try {
    return await getParkingDashboardHandler(request);
  } catch (err) {
    throw toHttpsError(err);
  }
});

export const removeParkingVehicle = onCall(secretlessCallableOptions, async (request) => {
  try {
    return await removeParkingVehicleHandler(request);
  } catch (err) {
    throw toHttpsError(err);
  }
});

export const runParkingAutoApplyNow = onCall(secretlessCallableOptions, async (request) => {
  try {
    return await runParkingAutoApplyNowHandler(request);
  } catch (err) {
    throw toHttpsError(err);
  }
});

export const registerFcmToken = onCall(secretlessCallableOptions, async (request) => {
  try {
    return await registerFcmTokenHandler(request);
  } catch (err) {
    throw toHttpsError(err);
  }
});

export const getInstructorEvaluationQuiz = onCall(secretlessCallableOptions, async (request) => {
  try {
    const staff = await requireStaff(request);
    return await getInstructorEvaluationQuizHandler(request, staff);
  } catch (err) {
    throw toHttpsError(err);
  }
});

export const submitInstructorEvaluationQuiz = onCall({ ...callableOptions, secrets: [googleDwdServiceAccountJson] }, async (request) => {
  try {
    const staff = await requireStaff(request);
    return await submitInstructorEvaluationQuizHandler(request, staff);
  } catch (err) {
    throw toHttpsError(err);
  }
});

export const adjustInstructorEvaluationEssayScore = onCall(secretlessCallableOptions, async (request) => {
  try {
    const staff = await requireStaff(request);
    return await adjustInstructorEvaluationEssayScoreHandler(request, staff);
  } catch (err) {
    throw toHttpsError(err);
  }
});

export const instructorApplicantEvaluationApi = onRequest(
  { ...publicRequestOptions, secrets: [googleDwdServiceAccountJson] },
  instructorApplicantEvaluationApiHandler,
);

export const recommendedMealSurveyApi = onRequest(publicRequestOptions, recommendedMealSurveyApiHandler);

export const instructorLessonWaitlistApi = onRequest(
  { ...publicRequestOptions, maxInstances: 2, secrets: [privateSurveyWebhookSecret] },
  createInstructorWaitlistApi({ db, secret: () => privateSurveyWebhookSecret.value() }),
);

export const instructorObservationSurveyApi = onRequest(
  { ...publicRequestOptions, secrets: [notionToken] },
  instructorObservationSurveyApiHandler,
);

export const recommendedMealPlanApi = onRequest(publicRequestOptions, recommendedMealPlanApiHandler);

export const instructorLessonParkingPreRegistrationApi = onRequest(
  instructorLessonParkingRequestOptions,
  instructorLessonParkingPreRegistrationApiHandler,
);

export const videoWatchEventApi = onRequest(videoWatchRequestOptions, videoWatchEventApiHandler);

export const getVideoWatchDashboard = onCall(secretlessCallableOptions, async (request) => {
  try {
    const staff = await requireStaff(request);
    requireManager(staff);
    return await getVideoWatchDashboardHandler(request);
  } catch (err) {
    throw toHttpsError(err);
  }
});

export const getRecommendedMealProgramReview = onCall(secretlessCallableOptions, async (request) => {
  try {
    const staff = await requireStaff(request);
    requireManager(staff);
    return await getRecommendedMealProgramReviewHandler(request, staff);
  } catch (err) {
    throw toHttpsError(err);
  }
});

export const generateRecommendedMealProgramDraft = onCall(secretlessCallableOptions, async (request) => {
  try {
    const staff = await requireStaff(request);
    requireManager(staff);
    return await generateRecommendedMealProgramDraftHandler(request, staff);
  } catch (err) {
    throw toHttpsError(err);
  }
});

export const saveRecommendedMealProgramDraft = onCall(secretlessCallableOptions, async (request) => {
  try {
    const staff = await requireStaff(request);
    requireManager(staff);
    return await saveRecommendedMealProgramDraftHandler(request, staff);
  } catch (err) {
    throw toHttpsError(err);
  }
});

export const generateRecommendedMealDraftOnSurveySubmitted = onDocumentCreated(
  {
    region: REGION,
    timeoutSeconds: 60,
    memory: "256MiB" as const,
    document: "recommendedMealProgramResponses/{responseId}",
  },
  async (event) => {
    const response = event.data?.data();
    if (!response) return;
    await generateRecommendedMealProgramDraftForSubmittedResponse(event.params.responseId, response);
  },
);

export const processParkingDiscountJob = onDocumentCreated(parkingDiscountJobOptions, async (event) => {
  const snap = event.data;
  if (!snap) return;
  await processParkingDiscountJobSnapshot(snap);
});

export const adminIssueStaffTempCode = onCall(secretlessCallableOptions, async (request) => {
  try {
    const staff = await requireStaff(request);
    return await adminIssueStaffTempCodeHandler(request, staff);
  } catch (err) {
    throw toHttpsError(err);
  }
});

export const getRefundMemberTickets = onCall(secretlessCallableOptions, async (request) => {
  try {
    return await getRefundMemberTicketsHandler(request);
  } catch (err) {
    throw toHttpsError(err);
  }
});

export const previewRefund = onCall(secretlessCallableOptions, async (request) => {
  try {
    return await previewRefundHandler(request);
  } catch (err) {
    throw toHttpsError(err);
  }
});

export const sendRefundAgreement = onCall(secretlessCallableOptions, async (request) => {
  try {
    return await sendRefundAgreementHandler(request);
  } catch (err) {
    throw toHttpsError(err);
  }
});

export const queueRefundStudioMateSms = onCall(secretlessCallableOptions, async (request) => {
  try {
    return await queueRefundStudioMateSmsHandler(request);
  } catch (err) {
    throw toHttpsError(err);
  }
});

export const getInstructorLessonRegistrationDashboard = onCall(secretlessCallableOptions, async (request) => {
  try {
    return await getInstructorLessonRegistrationDashboardHandler(request);
  } catch (err) {
    throw toHttpsError(err);
  }
});

export const operatorCreateInstructorLessonRegistration = onCall(secretlessCallableOptions, async (request) => {
  try {
    return await operatorCreateInstructorLessonRegistrationHandler(request);
  } catch (err) {
    throw toHttpsError(err);
  }
});

export const operatorQueueInstructorLessonCancellation = onCall(secretlessCallableOptions, async (request) => {
  try { return await operatorQueueInstructorLessonCancellationHandler(request); }
  catch (err) { throw toHttpsError(err); }
});

export const instructorLessonCalendarApi = onRequest(
  { ...publicRequestOptions, secrets: [notionToken] }, instructorLessonCalendarApiHandler,
);

export const confirmInstructorLessonBookingAndQueueAlimtalk = onCall({ ...callableOptions, secrets: [...callableOptions.secrets, notionToken] }, async (request) => {
  try {
    return await confirmInstructorLessonBookingAndQueueAlimtalkHandler(request);
  } catch (err) {
    throw toHttpsError(err);
  }
});

export const queueInstructorLessonConfirmationOnTicketVerified = onDocumentWritten(
  {
    region: REGION,
    document: "instructorLessonRegistrations/{registrationId}",
    secrets: [notionToken],
    retry: true,
  },
  async (event) => {
    await queueInstructorLessonConfirmationOnTicketVerifiedHandler({
      registrationId: event.params.registrationId,
      before: event.data?.before.exists ? event.data.before.data() : null,
      after: event.data?.after.exists ? event.data.after.data() : null,
    });
  },
);
