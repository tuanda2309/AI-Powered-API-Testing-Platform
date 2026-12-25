import { baseline, recipes, results, run, spec, testCases } from './fixtures';
export type { CleanSpec } from '../client/src/api';

class DemoActionError extends Error {
  constructor() {
    super('Demo only: this action is unavailable. / Bản demo chỉ hiển thị dữ liệu mẫu.');
  }
}

function notice() {
  let el = document.getElementById('demo-notice');
  if (!el) {
    el = document.createElement('div');
    el.id = 'demo-notice';
    el.setAttribute('role', 'status');
    el.style.cssText = 'position:fixed;bottom:16px;right:16px;z-index:100;background:#0f172a;color:white;padding:12px 16px;border-radius:8px;font:13px system-ui;box-shadow:0 4px 16px #0003;max-width:calc(100vw - 32px)';
    document.body.appendChild(el);
  }
  el.textContent = 'Demo · Chỉ xem dữ liệu mẫu / Sample data only';
  el.hidden = false;
  window.setTimeout(() => { if (el) el.hidden = true; }, 3500);
}

async function unavailable(): Promise<never> {
  notice();
  throw new DemoActionError();
}

// Prevent links intended for the live service from navigating away from the demo.
document.addEventListener('click', event => {
  const link = (event.target as Element | null)?.closest('a[href^="/api/"]');
  if (link) {
    event.preventDefault();
    notice();
  }
});
window.addEventListener('unhandledrejection', event => {
  if (event.reason instanceof DemoActionError) event.preventDefault();
});

export const api = {
  getAuthSession: async () => ({ required: false, authenticated: true }),
  login: async () => ({ authenticated: true }),
  listSpecs: async () => ({ specs: [spec] }),
  getSettings: async () => ({ hasApiKey: false, maskedKey: '', model: 'gemini-4-hydrogen' }),
  listRecipes: async () => ({ recipes }),
  listTests: async () => ({ testCases }),
  listRuns: async () => ({ runs: [run] }),
  getRun: async () => ({ run, results }),
  listBaselines: async () => ({ baselines: [baseline] }),
  importSpec: unavailable,
  updateSpec: unavailable,
  verifyRecipe: unavailable,
  updateRecipe: unavailable,
  generateTests: unavailable,
  createTest: unavailable,
  updateTest: unavailable,
  deleteTest: unavailable,
  importTestsJson: unavailable,
  runTests: unavailable,
  lockBaseline: unavailable,
  saveSettings: unavailable,
};
