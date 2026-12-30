import { fixedFields } from "./instructor-layout.mjs";
import {
  catalog,
  contract,
  contractPaths,
  answersValid,
} from "./contracts.mjs";
import { randomBytes, createHmac } from "node:crypto";
import {
  check,
  preflight,
  hash,
  paths,
  template,
  pilotHashes,
  verifyLedger,
} from "./pilot.mjs";
import { lines, seal, validate } from "./evidence.mjs";
const token = () => randomBytes(32).toString("hex");
const active = ["sent", "verified"];
const expiry = (d, now) =>
  active.includes(d.status) &&
  (d.until <= now || (d.status === "verified" && d.sessionUntil <= now))
    ? "expired"
    : d.status;
const summary = (d, now) => ({
  id: d.id,
  title: d.title,
  status: expiry(d, now),
  delivery: d.delivery,
  order: d.order,
  recipient: d.recipient,
  until: d.until,
  created: d.created,
});
const event = (d, time, action, actor) => d.log.push({ time, action, actor });
const doc = (id) => "archiveSignDocs/" + id;
const final = (id) => "archiveSignFinal/" + id;
const publicOps = ["open", "sign", "withdraw", "copy"];
export function service({
  db,
  transport,
  contracts,
  syntheticContracts = false,
  loadPages = () => [],
  secret,
  keys,
  approved,
  enabled = false,
  now = Date.now,
  allowed = pilotHashes,
}) {
  check(secret.length >= 32);
  const refs = (k) =>
    contracts && k.startsWith("case-") ? contractPaths(k) : paths(k);
  const pages = (s) => {
    const buffers = loadPages(s.template.kind,s.template.version);
    check(
      JSON.stringify(buffers.map(hash)) === JSON.stringify(s.attachments),
      "첨부 원본 불일치",
    );
    return buffers;
  };
  const authorized = (user, kind) =>
    kind === "instructor" || user?.scopes?.includes(kind) === true;
  const mac = (s) => createHmac("sha256", secret).update(s).digest("hex");
  const windowOpen = () => {
    const h = new Date(now() + 32400000).getUTCHours();
    check(h >= 9 && h < 23, "발송 가능 시간은 09시부터 23시 전까지입니다.");
  };
  return async function api(b, user) {
    const { op, key } = b;
    if (op === "open" && b.compact !== undefined) {
      check(Object.keys(b).length === 2 && typeof b.compact === "string" &&
        /^[a-f0-9]{24}\.[A-Za-z0-9_-]{22}$/.test(b.compact));
      const registration = "ilr_" + b.compact.slice(0,24);
      const route = await db.run(tx => tx.get("archiveSignRoutes/" + registration));
      check(route?.registrationId === registration && route.status === "sent" &&
        ["sign","completed"].includes(route.route));
      // The ordinary one-use open transaction still verifies the source, route,
      // message, member and expiry and consumes the credential atomically.
      const opened = await api({op:"open",id:route.id,link:hash(b.compact)},null);
      return opened.alreadySigned ? opened : {...opened,id:route.id};
    }
    check(!["otp", "verify"].includes(op));
    const admin = !publicOps.includes(op);
    if (admin)
      check(user?.studio === "5330" && user.uid && user.manager === true);
    const actor = admin ? user.uid : "recipient";
    if (op === "list")
      return (await db.list(user.studio))
        .filter((d) => authorized(user, d.kind))
        .map((d) => summary(d, now()));
    if (op === "preflight" || op === "create") {
      return db.run(async (tx) => {
        const custom =
          contracts && typeof key === "string" && key.startsWith("case-");
        const s = custom
          ? await contracts(tx, key, user)
          : await preflight(tx, key, now(), allowed);
        const definition = custom
          ? contract(catalog.find((f) => f.kind === s.kind))
          : template;
        check(
          authorized(user, definition.kind) && (!custom || syntheticContracts),
        );
        const { id, studio, order } = s;
        if (op === "preflight")
          return {
            order,
            date: s.date,
            amount: s.amount,
            title: definition.title,
            recipient: s.name[0] + "**",
            version: definition.version,
          };
        check(
          enabled && (custom || approved === hash(JSON.stringify(template))),
          "미승인 문서입니다.",
        );
        const p = refs(key);
        const proof = await tx.get(p.proof);
        const attachments = loadPages(definition.kind).map(hash);
        if (definition.layout)
          check(attachments.length === 3, "가입서 원본 3쪽 확인 필요");
        const source = JSON.stringify({
          ...s,
          template: definition,
          attachments,
          review: proof.reviewId,
          reviewer: proof.checkedBy,
          checkedAt: proof.checkedAt,
        });
        const d = {
          id,
          key,
          studio,
          order,
          recipient: s.name[0] + "**",
          title: definition.title,
          source,
          kind: definition.kind,
          sourceHash: hash(source),
          status: "ready",
          created: now(),
          delivery: "none",
          log: [],
        };
        event(d, now(), "발급 · " + proof.reviewId, actor);
        tx.create(doc(id), d);
        tx.update(p.job, { status: "archive_reserved", archiveSign: id });
        tx.update(p.registration, { archiveSign: { id, status: d.status } });
        return summary(d, now());
      });
    }
    const id = b.id;
    check(typeof id === "string" && /^[a-f0-9]{64}$/.test(id));
    const result = await db.run(async (tx) => {
      const d = await tx.get(doc(id)),
        t = now();
      if (!d && op === "open") {
        const ref = "archiveSignCompletedLinks/" + id,
          link = await tx.get(ref);
        check(
          link?.status === "sent" &&
            link.delivery === "accepted" &&
            link.until > t &&
            typeof b.link === "string" &&
            /^[a-f0-9]{64}$/.test(b.link) &&
            link.link === hash(id + "." + link.sourceHash + "." + b.link),
        );
        const r = await tx.get(paths(link.key).registration),
          route = await tx.get("archiveSignRoutes/" + link.key);
        check(
          route?.id === id &&
            route.status === "sent" &&
            route.route === "completed" &&
            route.sourceHash === link.sourceHash &&
            route.messageId === link.messageId &&
            !!route.messageId &&
            r?.evidence?.confirmationSolapiMessageId === route.messageId &&
            r.evidence.confirmationCandidateId === route.candidateId &&
            route.recipientHash === hash(r.memberPhone) &&
            route.ticketId === r.evidence.ticketId &&
            route.lessonDate === r.lessonDate &&
            !r.externalOrderReviewRequired &&
            r?.evidence?.studiomateMemberId === link.memberId &&
            r.externalOrder?.orderNo === link.order &&
            !r.cancellation &&
            !r.refund &&
            !r.refunded &&
            !r.cancellationJobId &&
            !/cancel|refund/.test(r.status),
        );
        tx.update(ref, { status: "viewed", viewedAt: t, link: null });
        return { alreadySigned: true };
      }
      check(
        d && (!admin || (d.studio === user.studio && authorized(user, d.kind))),
      );
      const s = JSON.parse(d.source),
        p = refs(d.key);
      const custom = s.template.kind !== "instructor";
      check(
        d.kind === s.template.kind &&
          (!custom || (contracts && syntheticContracts)),
      );
      check(hash(d.source) === d.sourceHash && s.id === id);
      const save = (action) => {
        event(d, t, action, actor);
        tx.set(doc(id), d);
        tx.update(p.registration, {
          archiveSign: { id, status: d.status, delivery: d.delivery },
        });
        return summary(d, t);
      };
      if (op === "detail") {
        tx.create("archiveSignReads/" + token(), {
          id,
          actor,
          time: t,
          action: "detail",
        });
        return {
          ...summary(d, t),
          log: d.log,
          version: s.template.version,
          hash: d.sourceHash,
          generation: d.generation || 0,
        };
      }
      const session = () =>
        check(
          typeof b.session === "string" &&
            /^[a-f0-9]{64}$/.test(b.session) &&
            d.session === mac(id + "." + d.sourceHash + "." + b.session) &&
            t < d.sessionUntil,
          "서명 세션이 만료되었습니다.",
        );
      if (op === "download" || op === "copy") {
        if (!admin) session();
        check(d.status === "done");
        const bundle = await tx.get(final(id));
        if (bundle.parts) {
          check(Number.isInteger(bundle.parts) && bundle.parts <= 16);
          const pieces = await Promise.all(
            Array.from({ length: bundle.parts }, (_, i) =>
              tx.get(final(id) + "/parts/" + i),
            ),
          );
          bundle.pdf = pieces.map((x) => x.bytes).join("");
        }
        validate(bundle, keys.publicKey, id);
        tx.create("archiveSignReads/" + token(), {
          id,
          actor,
          time: t,
          action: op,
        });
        return admin ? bundle : { pdf: bundle.pdf };
      }
      if (op === "sign" && d.status === "done") {
        session();
        return { status: "done" };
      }
      check(d.status !== "done" && enabled);
      if (op === "cancel") {
        check(["ready", "sent", "verified", "failed"].includes(d.status));
        d.status = "cancelled";
        d.link = null;
        d.session = null;
        return save("관리자 취소");
      }
      if (op === "rotate") {
        check(
          !custom &&
            ["sent", "verified"].includes(d.status) &&
            d.delivery === "accepted" &&
            b.generation === d.generation &&
            Number.isSafeInteger(d.generation) &&
            b.confirm === true,
        );
        Object.assign(d, {
          link: null,
          session: null,
          sessionUntil: null,
          until: null,
          status: "ready",
          delivery: "none",
          rotatedAt: t,
        });
        return save("기존 링크와 서명 세션 폐기 · 재발급 대기");
      }
      if (op === "send") {
        check(["ready", "failed"].includes(d.status));
        if (d.rotatedAt !== undefined && d.status === "ready") {
          const fresh = await tx.get(p.proof);
          check(
            b.generation === d.generation &&
              fresh?.checkedAt >= d.rotatedAt &&
              fresh.reviewId !== s.review &&
              fresh.reviewId !== d.lastReview,
            "폐기 후 새 원천 대조와 발송 확인이 필요합니다.",
          );
        }
        const currentReview = (await tx.get(p.proof)).reviewId;
        pages(s);
        if (custom) {
          const again = await contracts(tx, d.key, user, true);
          check(
            hash(
              JSON.stringify({
                ...again,
                template: contract(catalog.find((f) => f.kind === again.kind)),
                attachments: s.attachments,
                review: s.review,
                reviewer: s.reviewer,
                checkedAt: s.checkedAt,
              }),
            ) === d.sourceHash,
          );
        } else
          check(
            d.sourceHash ===
              hash(
                JSON.stringify({
                  ...(await preflight(tx, d.key, t, allowed, true)),
                  template,
                  attachments: s.attachments,
                  review: s.review,
                  reviewer: s.reviewer,
                  checkedAt: s.checkedAt,
                }),
              ) && approved === hash(JSON.stringify(template)),
          );
        windowOpen();
        const link = token();
        Object.assign(d, {
          attempt: token(),
          link: mac(id + "." + d.sourceHash + "." + link),
          generation: (d.generation || 0) + 1,
          sessionUntil: null,
          until: t + 86400000,
          status: "sending",
          delivery: "pending",
        });
        d.lastReview = currentReview;
        save("발송 선점 · 링크 " + d.generation + " · " + currentReview);
        return {
          dispatch: true,
          attempt: d.attempt,
          link,
          until: d.until,
          phone: s.phone,
          kind: s.template.kind,
          date: s.date,
        };
      }
      check(
        active.includes(d.status) && t < d.until,
        "사용할 수 없거나 만료된 링크입니다.",
      );
      if (op === "open") {
        check(
          d.status === "sent" &&
            d.delivery === "accepted" &&
            typeof b.link === "string" &&
            /^[a-f0-9]{64}$/.test(b.link) &&
            d.link ===
              (d.linkFormat === "combined-v2" && s.confirmationCandidate
                ? hash(id + "." + d.sourceHash + "." + b.link)
                : mac(id + "." + d.sourceHash + "." + b.link)),
          "이미 사용했거나 유효하지 않은 링크입니다.",
        );
        if (!custom) {
          await verifyLedger(tx, s);
          const r = await tx.get(p.registration),
            j = await tx.get(p.job);
          if (s.confirmationCandidate) {
            const route = await tx.get("archiveSignRoutes/" + d.key);
            check(
              route?.id === id &&
                route.route === "sign" &&
                route.sourceHash === d.sourceHash &&
                route.status === "sent" &&
                !!d.messageId &&
                route.messageId === d.messageId &&
                r?.evidence?.confirmationSolapiMessageId === d.messageId &&
                r.evidence.confirmationCandidateId === s.confirmationCandidate,
            );
          }
          check(
            r?.archiveSign?.id === id &&
              j?.archiveSign === id &&
              j.status === "archive_reserved" &&
              !j.documentId &&
              r.evidence?.studiomateMemberId === s.memberId &&
              r.evidence.ticketId === s.ticketId &&
              r.externalOrder?.orderNo === s.order &&
              r.memberName === s.name &&
              r.memberPhone === s.phone &&
              !r.cancellation &&
              !r.cancellationJobId &&
              !r.refund &&
              !r.refunded &&
              !r.externalOrderReviewRequired &&
              !/cancel|reject|refund/.test(r.status),
          );
        }
        const session = token();
        Object.assign(d, {
          link: null,

          session: mac(id + "." + d.sourceHash + "." + session),
          sessionUntil: Math.min(d.until, t + 900000),
          status: "verified",
        });
        save("전용 링크로 문서 열람 · 별도 본인인증 없음");
        return {
          session,
          ...(s.template.layout
            ? {
                layout: s.template.layout,
                fixed: fixedFields(s, t),
                lessonDate: s.date,
              }
            : {}),
          lines: lines({
            ...s,
            phone: "***-****-" + s.phone.slice(-4),
            name: s.name[0] + "**",
            order: "••••" + s.order.slice(-4),
          }),
          title: s.template.title,
          signatures: s.template.signatures.map(
            (k) => s.template.fields[k] || k,
          ),
          checks: s.template.checks,
          dates: s.template.dates,
          pages: pages(s).map((x) => x.toString("base64")),
          fields: s.template.fields,
          sourceHash: d.sourceHash,
        };
      }
      session();
      check(d.status === "verified");
      if (op === "withdraw") {
        d.status = "withdrawn";
        d.session = null;
        return save("서명 거절");
      }
      check(
        op === "sign" &&
          b.consent === true &&
          b.privacy === true &&
          b.sourceHash === d.sourceHash,
      );
      const { ink, answers } = b;
      const otherInk = b.otherInk ?? [];
      check(
        Array.isArray(otherInk) &&
          otherInk.length + 1 === s.template.signatures.length,
        "각 항목에 서명하세요.",
      );
      const validatePad = (ink) =>
        check(
          Array.isArray(ink) &&
            ink.length > 0 &&
            ink.length <= 100 &&
            JSON.stringify(ink).length < 32000 &&
            ink.every(
              (st) =>
                Array.isArray(st) &&
                st.length > 1 &&
                st.every(
                  (pt) =>
                    Array.isArray(pt) &&
                    pt.length === 2 &&
                    pt.every(Number.isInteger) &&
                    pt[0] >= 0 &&
                    pt[0] <= 480 &&
                    pt[1] >= 0 &&
                    pt[1] <= 160,
                ),
            ) &&
            ink.some((st) =>
              st.some(([x, y]) => Math.hypot(x - st[0][0], y - st[0][1]) > 12),
            ),
          "서명을 다시 그려 주세요.",
        );
      for (const pad of [ink, ...otherInk]) validatePad(pad);
      check(
        answersValid(s.template, answers, s, t),
        "필수 입력과 서명자 성명, 동의 항목을 확인하세요.",
      );
      let signedRegistration, finishCombined;
      if (custom) {
        const again = await contracts(tx, d.key, { studio: d.studio }, true);
        check(
          hash(
            JSON.stringify({
              ...again,
              template: s.template,
              attachments: s.attachments,
              review: s.review,
              reviewer: s.reviewer,
              checkedAt: s.checkedAt,
            }),
          ) === d.sourceHash,
        );
      } else {
        await verifyLedger(tx, s);
        const r = await tx.get(p.registration),
          j = await tx.get(p.job);
        signedRegistration = r;
        check(
          r.archiveSign?.id === id &&
            r.mode === "new_member" &&
            r.source?.sourceId === s.order &&
            r.lessonDate === s.date &&
            r.memberName === s.name &&
            r.ticketPrice === s.amount &&
            r.steps?.ticket?.status === "verified" &&
            r.steps.member?.status === "verified" &&
            !r.evidence.eformsignDocumentId &&
            ![
              "cancelled",
              "canceled",
              "completed",
              "rejected",
              "cancellation_pending",
              "cancellation_review",
            ].includes(r.status) &&
            !r.refund &&
            !r.refunded &&
            !r.cancellationJobId &&
            r.source.itemNo === s.itemNo &&
            r.source.siteCode === s.siteCode &&
            (s.confirmationCandidate
              ? d.messageId &&
                r.evidence.confirmationCandidateId ===
                  s.confirmationCandidate &&
                r.evidence.confirmationSolapiMessageId === d.messageId
              : r.evidence.confirmationSolapiMessageId === s.confirmation) &&
            !r.cancellation &&
            !r.externalOrderReviewRequired &&
            r.evidence.ticketId === s.ticketId &&
            r.evidence.studiomateMemberId === s.memberId &&
            r.memberPhone === s.phone &&
            r.externalOrder.orderNo === d.order &&
            j.status === "archive_reserved" &&
            j.archiveSign === id &&
            !j.documentId,
        );
        if (s.confirmationCandidate) {
          const { prepareFollowup } = await import("./followup.mjs");
          finishCombined = await prepareFollowup(tx, s, r, j, d);
        }
      }
      d.status = "done";
      save("전자서명 및 동의 완료");
      const bundle = await seal(
        {
          id,
          source: s,
          sourceHash: d.sourceHash,
          answers,
          ink,
          otherInk,
          inkHash: hash(JSON.stringify([ink, ...otherInk])),
          at: t,
          accessMethod: "dedicated_link",
          generation: d.generation,
          consent: true,
          privacy: true,
          log: d.log,
        },
        keys.privateKey,
        pages(s),
      );
      if (bundle.pdf.length > 800000) {
        const pieces = bundle.pdf.match(/.{1,700000}/g);
        check(pieces.length <= 16);
        pieces.forEach((bytes, i) =>
          tx.create(final(id) + "/parts/" + i, { bytes }),
        );
        delete bundle.pdf;
        bundle.parts = pieces.length;
      }
      tx.create(final(id), bundle);
      if (finishCombined) {
        finishCombined(bundle, keys.publicKey, t);
      } else if (!custom) {
        // Standalone documents retain manual review.
        const r = signedRegistration;
        const pending = {
          status: "review_required",
          label: "가입서 정보 반영",
          detail: "자체 가입서 서명 완료 · 회원 정보 반영 검토",
        };
        tx.update(p.registration, {
          steps: {
            ...r.steps,
            eformsign: {
              status: "verified",
              label: "강사회원 가입서",
              detail: "자체 전자서명 완료",
            },
            memo: pending,
          },
          status: "action_required",
          nextAction: pending.detail,
        });
        tx.create("archiveSignFollowups/" + id, {
          id,
          registrationId: d.key,
          studioId: d.studio,
          sourceHash: d.sourceHash,
          at: t,
          status: "review_required",
          kind: "instructor_profile",
        });
      }
      return { status: "done" };
    });
    if (!result.dispatch) return result;
    // Commit before transport. A lost response never reopens the claim.

    let receipt;
    try {
      windowOpen();
      receipt = await transport({ ...result, id, op });
    } catch {}
    return db.run(async (tx) => {
      const d = await tx.get(doc(id));
      check(d.status === "sending" && d.attempt === result.attempt);
      const state =
        receipt?.accepted === true && receipt.messageId
          ? "accepted"
          : receipt?.neverSubmitted === true
            ? "failed"
            : "unknown";
      {
        d.delivery = state;
        if (state === "failed") d.link = null;
        d.status = state === "accepted" ? "sent" : state;
      }
      event(
        d,
        now(),
        "문서 " + state + " " + (receipt?.messageId || ""),
        actor,
      );
      tx.set(doc(id), d);
      tx.update(refs(d.key).registration, {
        archiveSign: { id, status: d.status, delivery: d.delivery },
      });
      return summary(d, now());
    });
  };
}
