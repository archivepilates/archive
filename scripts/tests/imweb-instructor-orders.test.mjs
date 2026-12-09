import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import test from 'node:test';

// Keep the CI entry point and isolate each suite's clock mocks.
for (const suite of ['imweb-instructor-order-read', 'imweb-instructor-order-ingest',
  'instructor-round-exchange-operator', 'instructor-lesson-cancellation-queue']) {
  test(suite, () => {
    const file = fileURLToPath(new URL(`./${suite}.test.mjs`, import.meta.url));
    const env = { ...process.env };
    delete env.NODE_TEST_CONTEXT;
    execFileSync(process.execPath, ['--test', file], { env, stdio: 'inherit' });
  });
}
