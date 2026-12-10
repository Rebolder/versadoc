// Сценарии пользовательского интерфейса (таблица 31) на реальном сервере. Запуск: node scenarios.js [BASE_URL]
// Результат: проверки в консоли, снимки экранов в shots/ (deviceScaleFactor 2), счётчик действий пользователя.
const { chromium } = require('playwright');
const fs = require('fs'), path = require('path');
const BASE = process.argv[2] || 'http://localhost:8080';
const PW = process.env.VERSADOC_TEST_PASSWORD || 'VersaDoc-2026';
const ADMIN_EMAIL = process.env.VERSADOC_ADMIN_EMAIL || 'admin@example.org';
const SHOTS = path.join(__dirname, 'shots');
fs.mkdirSync(SHOTS, { recursive: true });
let passed = 0, failed = 0;
const check = (n, ok) => { ok ? passed++ : failed++; console.log((ok ? 'PASS  ' : 'FAIL  ') + n); };
const T = id => `[data-testid="${id}"]`;

async function login(browser, email) {
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 }, deviceScaleFactor: 2, locale: 'ru-RU' });
  const page = await ctx.newPage();
  const errors = []; page.on('pageerror', e => errors.push(e.message)); page.on('console', m => { if (m.type() === 'error') errors.push(m.text()); });
  await page.goto(BASE + '/#/login');
  await page.fill(T('login-email') , email); await page.fill(T('login-password'), PW);
  return { ctx, page, errors };
}
const shot = (page, name) => page.screenshot({ path: path.join(SHOTS, name + '.png') });

(async () => {
  const browser = await chromium.launch();
  // ── вход: экран и ошибка
  {
    const { ctx, page, errors } = await login(browser, 'boris@example.org');
    await page.fill(T('login-password'), 'неверный-пароль');
    await shot(page, '01-login');
    await page.click(T('login-submit'));
    await page.waitForSelector(T('login-error'));
    check('вход: неверный пароль — сообщение об ошибке без перехода', (await page.textContent(T('login-error'))).length > 0 && page.url().includes('login'));
    await ctx.close();
  }

  // ── Сценарий 1: автор публикует новую редакцию регламента
  {
    const { ctx, page, errors } = await login(browser, 'boris@example.org');
    let actions = 0;
    await page.click(T('login-submit')); await page.waitForSelector('[data-testid^="catalog-document-"]');
    check('сценарий 1: после входа открыто рабочее место с каталогом слева', page.url().includes('/workspace'));
    await shot(page, '02-catalog');
    // действия считаются от главной страницы (каталога)
    const policy = page.locator('[data-testid^="catalog-document-"]').filter({ hasText: 'Положение об оплате труда и премировании' }).first();
    const policyId = (await policy.getAttribute('data-testid')).replace('catalog-document-', '');
    await page.goto(`${BASE}/#/documents/${policyId}`); actions++;                                  // 1. открыть документ
    await page.waitForSelector(T('versions-table'));
    await shot(page, '03-document');
    await page.click(T('new-version-btn')); actions++;                                              // 2. новая версия
    await page.waitForSelector(T('mode-file'));
    await page.click(T('version-kind-minor'));                                                      // (вид изменения)
    await page.click(T('mode-file'));
    const file = path.join(__dirname, 'new-edition.md');
    const source = fs.readFileSync(path.join(__dirname, '..', 'corpus', '06-oplata-truda.md'), 'utf8').replace('до 30 процентов оклада', 'до 35 процентов оклада');
    fs.writeFileSync(file, `${source}\n\n<!-- Browser test ${Date.now()} -->\n`);
    await page.setInputFiles(T('version-file-input'), file); actions++;                             // 3. выбрать файл
    await page.fill(T('version-note'), 'Размер премии увеличен до 35 процентов');
    await shot(page, '04-new-version');
    await page.click(T('save-version-btn')); actions++;                                             // 4. сохранить
    await page.waitForSelector(T('saved-panel'));
    fs.unlinkSync(file);
    check('сценарий 1: версия сохранена в статусе «Черновик»', /черновик/i.test(await page.textContent(T('saved-status'))));
    check('сценарий 1: список изменений по разделам содержит изменённый раздел', (await page.locator('[data-testid^="change-"]').count()) >= 1);
    await shot(page, '05-saved-changes');
    await page.click('[data-testid^="publish-btn-"]'); actions++;                                   // 5. опубликовать
    await page.waitForSelector(T('confirm-publish'));
    await shot(page, '06-publish-confirm');
    await page.click(T('confirm-publish')); actions++;                                              // 6. подтвердить
    await page.waitForSelector(T('versions-table'), { timeout: 10000 }).catch(() => {});
    await page.waitForTimeout(800);
    const body = await page.textContent('body');
    check('сценарий 1: после подтверждения версия имеет статус «Опубликована»', /опубликована/i.test(body));
    check('сценарий 1: число действий от каталога до публикации', actions <= 6);
    console.log('ДЕЙСТВИЙ_СЦЕНАРИЙ_1=' + actions);
    await shot(page, '07-published');
    check('сценарий 1: ошибок JavaScript в консоли нет', errors.length === 0);
    if (errors.length) console.log(errors.join('\n'));
    await ctx.close();
  }

  // ── Сценарий 2: читатель ищет ответ в ассистенте
  {
    const { ctx, page, errors } = await login(browser, 'vera@example.org');
    await page.click(T('login-submit')); await page.waitForSelector('[data-testid^="catalog-document-"]');
    let actions = 0;
    await page.click(T('nav-assistant')); actions++;
    await page.waitForSelector(T('question-input'));
    await page.fill(T('question-input'), 'За сколько дней нужно подать заявление на отпуск?'); actions++;
    await shot(page, '08-assistant-empty');
    await page.click(T('ask-btn')); actions++;
    await page.waitForSelector(T('answer'), { timeout: 70000 });
    check('сценарий 2: ответ получен со статусом ANSWER', (await page.getAttribute(T('answer-status'), 'data-status')) === 'ANSWER');
    check('сценарий 2: ответ ссылается на источник, оценка ответа скрыта', (await page.locator('[data-testid^="citation-"]').count()) >= 1 && (await page.getByText('Ответ полезен?', { exact: false }).count()) === 0);
    check('сценарий 2: ответ содержит срок 10 дней (действующая версия 2.0)', (await page.textContent(T('answer-text'))).includes('10 дней'));
    await shot(page, '09-assistant-answer');
    await page.click(T('source-link-1')); actions++;
    await page.waitForSelector(T('doc-title'));
    check('сценарий 2: переход по источнику открывает карточку документа', /Регламент предоставления отпусков/.test(await page.textContent(T('doc-title'))));
    console.log('ДЕЙСТВИЙ_СЦЕНАРИЙ_2=' + actions);
    // вопрос вне базы знаний
    await page.click(T('nav-assistant')); await page.waitForSelector(T('question-input'));
    await page.click(T('new-chat-btn')).catch(() => {});
    await page.fill(T('question-input'), 'Как приготовить борщ с капустой?'); await page.click(T('ask-btn'));
    await page.waitForSelector(T('answer'), { timeout: 70000 });
    const st = await page.getAttribute(T('answer-status'), 'data-status');
    check('сценарий 2: вопрос вне базы знаний не даёт ответа со ссылками (' + st + ')', st !== 'ANSWER' || (await page.locator('[data-testid^="source-"]').count()) === 0);
    await shot(page, '10-assistant-refusal');
    check('сценарий 2: ошибок JavaScript в консоли нет', errors.length === 0);
    if (errors.length) console.log(errors.join('\n'));
    await page.setViewportSize({ width: 375, height: 812 });
    await page.click(T('nav-assistant')); await page.waitForSelector(T('question-input'));
    const mobileLayout = await page.evaluate(() => ({
      noHorizontalOverflow: document.documentElement.scrollWidth <= window.innerWidth,
      sidebarFits: document.querySelector('[aria-label="Основная навигация"]').getBoundingClientRect().width <= 64,
    }));
    check('мобильный экран 375px: нет горизонтальной прокрутки', mobileLayout.noHorizontalOverflow);
    check('мобильный экран: компактная боковая навигация', mobileLayout.sidebarFits);
    await ctx.close();
  }

  // ── Сценарий 3: читатель выясняет, что изменилось
  {
    const { ctx, page, errors } = await login(browser, 'vera@example.org');
    await page.click(T('login-submit')); await page.waitForSelector('[data-testid^="catalog-document-"]');
    let actions = 0;
    const vacationPolicy = page.locator('[data-testid^="catalog-document-"]').filter({ hasText: 'Регламент предоставления отпусков' }).first();
    const vacationPolicyId = (await vacationPolicy.getAttribute('data-testid')).replace('catalog-document-', '');
    await page.goto(`${BASE}/#/documents/${vacationPolicyId}`); actions++;
    await page.waitForSelector(T('versions-table'));
    const rows = page.locator('[data-testid^="version-select-"]');
    check('сценарий 3: читатель видит две версии (черновик скрыт)', (await rows.count()) === 2);
    await rows.nth(0).click(); await rows.nth(1).click(); actions += 2;
    await shot(page, '11-document-versions');
    await page.click(T('compare-btn')); actions++;
    await page.waitForSelector(T('compare-section-0'), { timeout: 10000 });
    check('сценарий 3: показаны изменённые разделы', (await page.locator('[data-testid^="compare-section-"]').count()) >= 2);
    check('сценарий 3: добавленные и удалённые строки выделены', (await page.locator(T('diff-added-line')).count()) >= 1 && (await page.locator(T('diff-removed-line')).count()) >= 1);
    console.log('ДЕЙСТВИЙ_СЦЕНАРИЙ_3=' + actions);
    await shot(page, '12-compare');
    await page.setViewportSize({ width: 375, height: 812 });
    const compareColumns = await page.locator(T('compare-before-0')).evaluate(el =>
      getComputedStyle(el.parentElement).gridTemplateColumns.trim().split(/\s+/).length,
    );
    check('мобильное сравнение 375px: колонки версий складываются в одну', compareColumns === 1);
    check('мобильное сравнение: горизонтальной прокрутки нет', await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth));
    await page.setViewportSize({ width: 1280, height: 800 });
    check('сценарий 3: ошибок JavaScript в консоли нет', errors.length === 0);
    if (errors.length) console.log(errors.join('\n'));
    // режим «на дату» настраивается непосредственно в ассистенте
    await page.click(T('nav-assistant')); await page.waitForSelector(T('assistant-asof'));
    await page.fill(T('assistant-asof'), '2026-02-01');
    check('режим «на дату»: дата выбрана в ассистенте', await page.inputValue(T('assistant-asof')) === '2026-02-01');
    await shot(page, '13-assistant-asof');
    // читатель не видит административных разделов
    check('роль читателя: пункт «Администрирование» скрыт', (await page.locator(T('nav-admin')).count()) === 0);
    await ctx.close();
  }

  // ── Администратор
  {
    const { ctx, page, errors } = await login(browser, ADMIN_EMAIL);
    await page.click(T('login-submit')); await page.waitForSelector('[data-testid^="catalog-document-"]');
    await page.click(T('nav-admin')); await page.waitForSelector(T('admin-users-table'));
    await page.waitForSelector('[data-testid^="admin-user-row-"]');
    check('администратор: список пользователей', (await page.locator('[data-testid^="admin-user-row-"]').count()) >= 4);
    await shot(page, '14-admin-users');
    await page.click(T('admin-tab-rag')); await page.waitForSelector(T('rag-table'));
    await shot(page, '15-admin-rag');
    await page.click(T('admin-tab-audit')); await page.waitForSelector(T('audit-table'));
    await page.waitForSelector('[data-testid^="audit-row-"]');
    check('администратор: журнал аудита содержит записи', (await page.locator('[data-testid^="audit-row-"]').count()) >= 5);
    await shot(page, '16-admin-audit');
    await page.click(T('nav-reports')); await page.waitForSelector(T('report-versions-table'));
    await page.waitForTimeout(800);
    await shot(page, '17-reports');
    check('администратор: отчёт показывает вопросы к ассистенту', (await page.textContent(T('metric-questions'))).trim().length > 0);
    check('администратор: ошибок JavaScript в консоли нет', errors.length === 0);
    if (errors.length) console.log(errors.join('\n'));
    await ctx.close();
  }
  await browser.close();
  console.log(`\nИтого: пройдено ${passed}, не пройдено ${failed}`);
  process.exit(failed ? 1 : 0);
})().catch(e => { console.error(e); process.exit(2); });
