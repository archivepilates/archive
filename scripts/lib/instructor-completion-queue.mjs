// Check registration eligibility before spending the per-run completion budget.
// The completion transaction independently rechecks cancellation after selection.
export async function selectUnblockedCompletionChecks(sorted, limit, readRegistrations) {
  const selected = [];
  for (let offset = 0; offset < sorted.length && selected.length < limit; offset += 20) {
    const group = sorted.slice(offset, offset + 20);
    const registrations = new Map((await readRegistrations(group.map(({ ref }) => ref.id)))
      .map((snapshot) => [snapshot.id, snapshot.data()]));
    for (const candidate of group) {
      const registration = registrations.get(candidate.ref.id);
      if (!registration || registration.status === "cancelled" || registration.cancellation?.jobId) continue;
      selected.push(candidate);
      if (selected.length === limit) break;
    }
  }
  return selected;
}
