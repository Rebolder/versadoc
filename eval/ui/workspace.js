const { chromium } = require('playwright');

const BASE = process.argv[2] || 'http://localhost';
const PASSWORD = process.env.VERSADOC_TEST_PASSWORD || 'VersaDoc-2026';
const ADMIN_EMAIL = process.env.VERSADOC_ADMIN_EMAIL || 'admin@example.org';
const selector = id => `[data-testid="${id}"]`;

(async () => {
  const browser = await chromium.launch();
  const context = await browser.newContext({ viewport: { width: 1280, height: 800 }, locale: 'ru-RU' });
  const page = await context.newPage();
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));

  try {
    await page.goto(`${BASE}/#/login`);
    await page.fill(selector('login-email'), ADMIN_EMAIL);
    await page.fill(selector('login-password'), PASSWORD);
    await page.click(selector('login-submit'));
    await page.waitForSelector(selector('nav-catalog'));
    await page.waitForFunction(() => document.querySelectorAll('[data-testid^="catalog-document-"]').length > 0);

    const docs = page.locator('[data-testid^="catalog-document-"]');
    const count = await docs.count();
    await page.click(selector('nav-catalog'));
    await page.waitForFunction(() => document.querySelectorAll('[data-testid^="catalog-document-"]').length === 0);
    await page.click(selector('nav-catalog'));
    await page.waitForFunction(() => document.querySelectorAll('[data-testid^="catalog-document-"]').length > 0);

    const first = docs.first();
    const firstId = (await first.getAttribute('data-testid')).replace('catalog-document-', '');
    await first.click();
    await page.waitForSelector(selector('workspace-artifact-title'));
    await page.waitForSelector(selector('workspace-artifact-content'));
    await page.waitForSelector(selector('version-history-graph'));
    if (await page.locator('[data-testid^="history-graph-node-"]').count() < 2) {
      throw new Error('Document version history should show at least two versions');
    }
    if (!page.url().includes(`/workspace?documentId=${firstId}`)) throw new Error('Catalog entry did not open its document');
    if (!(await page.locator(selector('workspace-artifact-content')).innerText()).trim()) throw new Error('Document content is empty');
    if (await page.locator(selector('workspace-library')).count()) throw new Error('The removed workbench panel is still rendered');
    if (await page.locator(selector('workspace-search')).count()) throw new Error('Document filters should not be shown');
    if (await page.getByText('Открыта', { exact: true }).count()) throw new Error('The opened-version label should be removed');

    const historyPanel = await page.locator(selector('document-version-history')).boundingBox();
    const editorPanel = await page.locator(selector('document-editor')).boundingBox();
    if (!historyPanel || !editorPanel || historyPanel.x <= editorPanel.x) throw new Error('Version history is not positioned to the right of the editor');

    await page.setViewportSize({ width: 375, height: 812 });
    const mobile = await page.evaluate(() => ({
      viewportWidth: innerWidth,
      pageWidth: document.documentElement.scrollWidth,
      nestedScrollAreas: Array.from(document.querySelector('[data-testid="document-workspace"]').querySelectorAll('*'))
        .filter(element => ['auto', 'scroll'].includes(getComputedStyle(element).overflowY)).length,
    }));
    if (mobile.pageWidth > mobile.viewportWidth) throw new Error('Horizontal overflow at 375px');
    if (mobile.nestedScrollAreas) throw new Error('Unexpected nested scroll areas in the document workspace');

    await page.setViewportSize({ width: 1280, height: 800 });
    const edit = page.locator(selector('document-edit'));
    if (await edit.count()) {
      await edit.click();
      const editor = page.locator(selector('document-editor-input')).locator('textarea');
      if (!(await editor.isVisible())) throw new Error('Editable document text area is missing');
      const initialText = await editor.inputValue();
      await editor.fill(`${initialText}\n`);
      await page.waitForSelector(selector('draft-save-status'));
      if ((await page.locator(selector('draft-save-status')).innerText()).trim() !== 'Изменения будут сохранены автоматически') {
        throw new Error('Autosave pending state is not shown');
      }
      await editor.fill(initialText);
      await page.click(selector('document-edit-done'));
      if (await page.getByText('Ответ полезен?', { exact: false }).count()) throw new Error('Answer rating prompt should be removed');
    }

    await page.goto(`${BASE}/#/workspace`);
    await page.waitForSelector(selector('document-editor'));
    if (!(await page.getByText('Выберите документ', { exact: true }).count())) throw new Error('Empty editor prompt is missing');
    if (await page.locator(selector('workspace-artifact-content')).count()) throw new Error('A document should not be selected by default');

    await page.route('**/api/v1/assistant/sessions', route => route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify([
        { sessionId: 999, firstQuestion: '????? ????? ????' },
        { sessionId: 1000, firstQuestion: 'Какие есть документы?' },
      ]),
    }));
    await page.goto(`${BASE}/#/assistant`);
    await page.waitForSelector(selector('question-input'));
    await page.waitForSelector(selector('session-999'));
    if ((await page.locator(selector('session-999')).innerText()).trim() !== 'Текст вопроса повреждён') {
      throw new Error('Damaged question marks should use a readable chat title');
    }
    if ((await page.locator(selector('session-1000')).innerText()).trim() !== 'Какие есть документы?') {
      throw new Error('Valid chat titles should remain unchanged');
    }
    await page.fill(selector('question-input'), 'Проверка этапов ответа');
    await page.route('**/api/v1/assistant/questions/*/progress', route => route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({ phase: 'GENERATING' }),
    }));
    await page.route('**/api/v1/assistant/questions', async route => {
      await new Promise(resolve => setTimeout(resolve, 2400));
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({ messageId: 1, sessionId: null, status: 'ANSWER', text: 'Тестовый ответ [1]', citations: [] }),
      });
    });
    await page.press(selector('question-input'), 'Enter');
    await page.waitForSelector(selector('assistant-busy'));
    await page.waitForFunction(() => {
      const current = document.querySelector('[data-testid="assistant-busy-phase"]');
      return current?.getAttribute('data-phase') === 'GENERATING';
    });
    const progressText = await page.locator(selector('assistant-busy-phase')).innerText();
    await page.waitForFunction(initial => {
      const current = document.querySelector('[data-testid="assistant-busy-phase"]');
      return current && current.textContent !== initial && current.getAttribute('data-phase') === 'GENERATING';
    }, progressText, { timeout: 4000 });
    await page.waitForSelector(selector('answer'));
    if (await page.getByText('Ответ полезен?', { exact: false }).count()) throw new Error('Answer rating prompt should be removed');

    if (errors.length) throw new Error(`Browser errors: ${errors.join('; ')}`);
    console.log(`PASS: catalog header expands and collapses ${count} documents`);
    console.log('PASS: selected document and version history render in the new layout');
    console.log('PASS: no workbench panel, filters, open marker, or answer rating prompt');
    console.log('PASS: empty editor state and animated assistant processing render');
    console.log('PASS: no horizontal overflow at 375px');
  } finally {
    await context.close();
    await browser.close();
  }
})().catch(error => {
  console.error(error);
  process.exitCode = 1;
});
