const { chromium } = require('playwright');

const BASE = process.argv[2] || 'http://localhost';
const PASSWORD = process.env.VERSADOC_TEST_PASSWORD || 'VersaDoc-2026';
const ADMIN_EMAIL = process.env.VERSADOC_ADMIN_EMAIL || 'admin@example.org';
const selector = id => `[data-testid="${id}"]`;
const screens = [];

async function verifyDarkTheme(page, screen) {
  const styles = await page.evaluate(() => ({
    background: getComputedStyle(document.body).backgroundColor,
    font: getComputedStyle(document.body).fontFamily,
    linearGradients: Array.from(document.querySelectorAll('*')).filter(element =>
      getComputedStyle(element).backgroundImage.includes('gradient'),
    ).length,
    shellLayout: (() => {
      const nav = document.querySelector('aside[aria-label="Основная навигация"]');
      const main = document.querySelector('#main-content');
      if (!nav || !main) return null;
      return {
        navRight: nav.getBoundingClientRect().right,
        mainLeft: main.getBoundingClientRect().left,
        contextLeft: main.querySelector('aside[data-testid="sidebar"]')?.getBoundingClientRect().left ?? null,
        mainRight: main.getBoundingClientRect().right,
      };
    })(),
    nestedScrollAreas: (() => {
      const root = document.querySelector('[data-testid="sidebar"]')?.parentElement;
      if (!root) return 0;
      return Array.from(root.querySelectorAll('*')).filter(element =>
        ['auto', 'scroll'].includes(getComputedStyle(element).overflowY) &&
        element.scrollHeight > element.clientHeight + 1,
      ).length;
    })(),
  }));
  if (styles.background !== 'rgb(25, 25, 25)') {
    throw new Error(`${screen} has unexpected page background: ${styles.background}`);
  }
  if (!styles.font.startsWith('Inter,')) {
    throw new Error(`${screen} is not using the shared UI font stack`);
  }
  if (styles.linearGradients > 0) {
    throw new Error(`${screen} has ${styles.linearGradients} gradient surfaces`);
  }
  if (styles.shellLayout) {
    if (styles.shellLayout.navRight > styles.shellLayout.mainLeft + 1) {
      throw new Error(`${screen} is not using a separate left navigation rail`);
    }
    if (
      styles.shellLayout.contextLeft !== null &&
      styles.shellLayout.contextLeft < styles.shellLayout.mainLeft + (styles.shellLayout.mainRight - styles.shellLayout.mainLeft) / 2
    ) {
      throw new Error(`${screen} context panel is not positioned on the right`);
    }
  }
  if (styles.nestedScrollAreas > 0) {
    throw new Error(`${screen} has ${styles.nestedScrollAreas} nested vertical scroll areas`);
  }
  screens.push(screen);
}

(async () => {
  const browser = await chromium.launch();
  const context = await browser.newContext({ viewport: { width: 1280, height: 800 } });
  const page = await context.newPage();
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));

  try {
    await page.goto(`${BASE}/#/login`);
    await verifyDarkTheme(page, 'login');
    await page.fill(selector('login-email'), ADMIN_EMAIL);
    await page.fill(selector('login-password'), PASSWORD);
    await page.click(selector('login-submit'));
    await page.waitForSelector(selector('nav-catalog'));

    await page.waitForSelector('[data-testid^="catalog-document-"]');
    await verifyDarkTheme(page, 'catalog');
    await page.locator('[data-testid^="catalog-document-"]').first().click();
    await page.waitForSelector(selector('workspace-artifact-title'));
    await page.waitForSelector(selector('workspace-artifact-content'));
    await verifyDarkTheme(page, 'document');

    await page.click(selector('nav-assistant'));
    await page.waitForSelector(selector('question-input'));
    await page.waitForSelector(selector('new-chat-btn'));
    await page.click(selector('new-chat-btn'));
    await verifyDarkTheme(page, 'assistant');
    const composer = await page.locator(selector('assistant-composer')).boundingBox();
    if (!composer || composer.y + composer.height < 700) {
      throw new Error('Assistant composer is not pinned to the bottom of the viewport');
    }

    const question = page.locator(selector('question-input'));
    if (await page.locator(selector('question-counter')).count()) {
      throw new Error('Question character count should be hidden until near the limit');
    }
    await question.fill('x'.repeat(1800));
    await page.waitForSelector(selector('question-counter'));
    await question.fill('');

    let submittedQuestion;
    await page.route('**/api/v1/assistant/questions', async route => {
      submittedQuestion = JSON.parse(route.request().postData()).question;
      await new Promise(resolve => setTimeout(resolve, 350));
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({ messageId: 1, sessionId: null, status: 'ANSWER', text: 'Тестовый ответ', citations: [] }),
      });
    });
    await page.route('**/api/v1/assistant/questions/*/progress', route => route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({ phase: 'SEARCHING' }),
    }));
    await question.fill('Первая строка');
    await question.press('Shift+Enter');
    await question.pressSequentially('Вторая строка');
    await question.press('Enter');
    await page.waitForSelector(selector('assistant-busy'));
    if ((await page.locator(selector('assistant-busy-phase')).getAttribute('data-phase')) !== 'SEARCHING'
      || !(await page.locator(selector('assistant-busy-phase')).innerText()).includes('Сопоставляю вопрос')) {
      throw new Error('Assistant progress does not reflect the server-reported search stage');
    }
    await page.waitForSelector(selector('answer'));
    if (submittedQuestion !== 'Первая строка\nВторая строка') {
      throw new Error('Enter should submit while Shift+Enter inserts a newline');
    }
    if (await page.locator(selector('answer-disclaimer')).count()) {
      throw new Error('Assistant disclaimer should not be displayed');
    }

    await page.click(selector('nav-admin'));
    await page.waitForSelector(selector('admin-users-table'));
    await verifyDarkTheme(page, 'administration');

    await page.click(selector('nav-reports'));
    await page.waitForSelector(selector('report-versions-table'));
    await verifyDarkTheme(page, 'reports');

    if (errors.length) throw new Error(`Browser errors: ${errors.join('; ')}`);
    console.log(`PASS: shared dark palette and font on ${screens.join(', ')}`);
    console.log('PASS: no uncaught browser errors');
  } finally {
    await context.close();
    await browser.close();
  }
})().catch(error => {
  console.error(error);
  process.exitCode = 1;
});
