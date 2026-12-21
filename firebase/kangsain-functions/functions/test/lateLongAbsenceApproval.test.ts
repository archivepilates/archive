import test from "node:test";
import assert from "node:assert/strict";
import { lateLongAbsenceApprovalWindow } from "../src/alimtalk/queueDailyAlimtalk";

test("late proof is reviewed only after morning selection and before evening", () => {
  const at = (time: string) => new Date(`2026-12-21T${time}:00+09:00`);
  assert.equal(lateLongAbsenceApprovalWindow(at("11:30")), false);
  assert.equal(lateLongAbsenceApprovalWindow(at("11:39")), false);
  assert.equal(lateLongAbsenceApprovalWindow(at("11:40")), true);
  assert.equal(lateLongAbsenceApprovalWindow(at("18:59")), true);
  assert.equal(lateLongAbsenceApprovalWindow(at("19:00")), false);
});
