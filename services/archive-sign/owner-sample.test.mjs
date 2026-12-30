import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { action, templateId, oneShot, records } from "./owner-sample.mjs";
function fixture() {
  const t = { phone: "01000000000", memberId: "sample", name: "테스트" };
  const row = {
    studio_id: 5330,
    mobile: t.phone,
    id: t.memberId,
    name: t.name,
    deleted_at: null,
  };
  const proof = {
    native: { status: "verified", matchCount: 1, member: t },
    detail: { ...row },
    list: { can_view_phone: true, can_view_members: true, members: [row] },
  };
  const remote = {
    ...JSON.parse(
      readFileSync(new URL("./template/confirmation-v2.json", import.meta.url)),
    ),
    status: "APPROVED",
    channelId: "KA01PF260511123407631PSoAflYAVXs",
    templateId,
  };
  let locked = false;
  const calls = [];
  const input = {
    apply: true,
    key: "a".repeat(64),
    recipient: t,
    remote,
    identity: async () => proof,
    verifyLinks: async (links) => assert.match(links[2], /#v1\.OWNER-a{64}$/),
    prior: async () => locked,
    history: async () => ({ messageList: {} }),
    claim: async (data, fresh) => {
      fresh();
      assert(!locked);
      locked = true;
      assert.equal(data.action, action);
      assert(!JSON.stringify(data).includes(t.phone));
    },
    record: async () => {},
    post: async (payload) => {
      calls.push(payload);
      return { messageList: [{ messageId: "M12345" }] };
    },
    now: () => Date.parse("2026-12-27T19:00:00+09:00"),
  };
  return { calls, input, proof, locked: () => locked };
}
test("concurrent calls consume exactly one owner-only sample", async () => {
  const f = fixture();
  const results = await Promise.allSettled([
    oneShot(f.input),
    oneShot(f.input),
  ]);
  assert.equal(results.filter((x) => x.status === "fulfilled").length, 1);
  assert.equal(f.calls.length, 1);
  const b = f.calls[0];
  assert.equal(b.allowDuplicates, false);
  assert.equal(b.strict, true);
  assert.equal(b.messages.length, 1);
  const m = b.messages[0];
  assert.equal(m.to, f.input.recipient.phone);
  assert.equal(m.type, "ATA");
  assert.equal(m.kakaoOptions.disableSms, true);
  assert.equal(m.kakaoOptions.templateId, templateId);
  assert.equal(Object.keys(m.kakaoOptions.variables).length, 6);
  assert.match(m.kakaoOptions.variables["#{이름}"], /테스트/);
});
test("review performs no claim or dispatch", async () => {
  const f = fixture();
  await oneShot({ ...f.input, apply: false });
  assert(!f.locked());
  assert.equal(f.calls.length, 0);
});
for (const [label, mutate] of Object.entries({
  badKey: (f) => (f.input.key = "bad"),
  pending: (f) => (f.input.remote.status = "INSPECTING"),
  template: (f) => (f.input.remote.templateId = "other"),
  link: (f) => (f.input.remote.buttons[2].linkPc = "https://example.invalid"),
  banner: (f) => (f.input.remote.imageId = "other"),
  duplicate: (f) => (f.input.prior = async () => true),
  provider: (f) =>
    (f.input.history = async () => ({
      messageList: { a: { kakaoOptions: { templateId } } },
    })),
  page: (f) =>
    (f.input.history = async () => ({ messageList: {}, nextKey: "more" })),
  different: (f) => (f.proof.detail.id = "different"),
  shared: (f) => f.proof.list.members.push({ ...f.proof.detail }),
  masked: (f) => (f.proof.list.can_view_phone = false),
  wrongSite: (f) => (f.proof.detail.studio_id = 0),
  quiet: (f) => (f.input.now = () => Date.parse("2026-12-27T23:00:00+09:00")),
})) {
  test("block " + label, async () => {
    const f = fixture();
    mutate(f);
    await assert.rejects(oneShot(f.input));
    assert(!f.locked());
    assert.equal(f.calls.length, 0);
  });
}
test("timeout leaves irreversible claim", async () => {
  const f = fixture();
  let n = 0;
  f.input.post = async () => {
    n++;
    throw Error("timeout");
  };
  await assert.rejects(oneShot(f.input));
  await assert.rejects(oneShot(f.input));
  assert.equal(n, 1);
  assert(f.locked());
});
test("custom key in history blocks test even without template details", () =>
  assert.equal(
    records({ messageList: [{ customFields: { archiveActionKey: action } }] })
      .length,
    1,
  ));
test("only the exact delivered December 27 sample is unrelated", () => {
  const old = {
    messageId: "M4V202612272001563SYHXB3EP0PGJFW",
    customFields: {
      archiveActionKey: "archive_sign_combined_owner_sample_261226_v1",
    },
    statusCode: "4000",
    kakaoOptions: { templateId },
  };
  assert.equal(records({ messageList: [old] }).length, 0);
  for (const patch of [
    { statusCode: "2000" },
    { messageId: "other" },
    { customFields: { archiveActionKey: action } },
  ])
    assert.equal(records({ messageList: [{ ...old, ...patch }] }).length, 1);
});
