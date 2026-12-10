# data-testid (kebab-case)

Поля ввода: id стоит на самом `<input>`/`<textarea>`/`<select>`.
`<id>` — числовой идентификатор из API; `<n>` — номер источника; `<i>` — индекс строки с 0.

## Общее
- `app-title`, `user-name`, `nav-catalog`, `nav-assistant`, `nav-admin`, `nav-reports`, `nav-logout`
- `sidebar` (левая панель), `no-access`, `no-roles`
- `confirm-publish`, `confirm-restore`, `confirm-block`, `confirm-reindex`, `confirm-cancel`, `confirm-error`
- `*-error` — блоки ошибок (`error-alert` по умолчанию), `loading`, `busy`

## 1. Вход
`login-email`, `login-password`, `login-submit`, `login-error`, `login-notice` (сеанс истёк)

## 2. Каталог
`catalog-search`, `catalog-workspace-filter`, `catalog-type-filter`, `catalog-status-filter`, `catalog-asof`, `catalog-reset`,
`catalog-table`, `doc-row-<id>`, `doc-link-<id>`, `catalog-pagination`, `catalog-empty`, `asof-notice`, `catalog-error`,
`doc-create-btn`; диалог создания: `create-doc-workspace`, `create-doc-type`, `create-doc-title`, `create-doc-text`, `create-doc-note`, `create-doc-submit`, `create-doc-cancel`, `create-doc-error`

## 3. Карточка документа
`doc-title`, `doc-notice`, `back-to-catalog`, `versions-table`, `version-row-<versionId>`, `version-select-<versionId>`, `version-status-<versionId>`,
`compare-btn`, `view-btn-<versionId>`, `new-version-btn`, `publish-btn-<versionId>` (черновики), `restore-btn-<versionId>` (заменённые),
`download-source-link`, `version-text-view`, `action-error`, `download-error`

## 4. Сравнение
`compare-from`, `compare-to`, `compare-summary`, `compare-section-<i>`, `compare-before-<i>`, `compare-after-<i>`, `compare-empty`,
`diff-added-line` (+), `diff-removed-line` (−), `compare-full-toggle`, `compare-full`, `compare-full-from`, `compare-full-to`, `back-to-document`

## 5. Новая версия
`version-kind-major`, `version-kind-minor`, `version-note`, `mode-text`, `mode-file`, `version-text`, `version-file-input`, `version-file-name`,
`save-version-btn`, `save-conflict` (409), `save-error`, `saving`, `cancel-btn`, `inserted-warning`,
`saved-panel`, `saved-title`, `saved-status`, `changes-list`, `change-<i>`, `summary-btn`, `summary-text`, `summary-unavailable` (503), `summary-busy`,
`publish-btn-<versionId>` (сохранённая версия), `publish-confirm-text`,
`draft-btn`, `draft-instruction`, `draft-run`, `draft-result`, `draft-text`, `draft-refusal`, `draft-fragments-note`, `draft-insert-btn`, `draft-close`, `draft-busy`, `draft-error`;
в диалоге источники с префиксом `draft-`: `draft-citation-<n>`, `draft-source-<n>`, `draft-sources`

## 6. Ассистент
`question-input`, `question-counter`, `ask-btn`, `assistant-workspace`, `assistant-asof`, `assistant-busy` («Поиск источников…»), `assistant-error`,
`new-chat-btn`, `session-<sessionId>`, `sessions-empty`, `assistant-hint`, `user-question`,
последний ответ: `answer`, `answer-status` (атрибут `data-status` = ANSWER|REFUSAL|FRAGMENTS_ONLY), `answer-text`, `answer-disclaimer`,
`citation-<n>` (кликабельная ссылка [n] в тексте), `source-<n>` (`data-active`), `source-link-<n>`, `sources`, `rate-up`, `rate-down`, `rating-state`;
более ранние ответы диалога имеют те же id с префиксом `h<индекс>-` (например `h3-rate-up`)

## 7. Администрирование
Вкладки: `admin-tab-users`, `admin-tab-spaces`, `admin-tab-rag`, `admin-tab-audit`; панель `admin-panel-<tab>`; `admin-notice`
- Пользователи: `admin-user-search`, `admin-user-create`, `admin-users-table`, `admin-user-row-<id>`, `admin-user-roles-<id>`, `admin-user-block-<id>`;
  создание: `user-create-email`, `user-create-name`, `user-create-password`, `user-create-submit`, `user-create-cancel`, `user-create-error`;
  роли: `roles-<workspaceId>-reader|author|admin`, `roles-ws-<workspaceId>`, `roles-save`, `roles-cancel`, `roles-error`
- Пространства и типы: `workspace-create-btn`, `workspaces-table`, `workspace-row-<id>`, `workspace-name`, `workspace-desc`, `workspace-submit`, `workspace-cancel`;
  `doctype-create-btn`, `doctypes-table`, `doctype-row-<id>`, `doctype-name`, `doctype-desc`, `doctype-submit`, `doctype-cancel`
- RAG: `rag-table`, `rag-<параметр>` (embeddingModel, dimension, chunkSize, chunkOverlap, topK, minScore, contextLimit, questionLimit), `rag-reindex-btn`, `reindex-result`
- Аудит: `audit-user-filter`, `audit-entity-filter`, `audit-table`, `audit-row-<i>`, `audit-prev`, `audit-next`, `audit-page`, `audit-empty`

## 8. Отчёты
`report-from`, `report-to`, `report-reset`, `report-range-error`, `report-export-csv`, `report-loading`,
`metric-questions`, `metric-answers`, `metric-refusals`, `metric-refusal-percent`,
`report-versions-table`, `report-status-published|draft|replaced`, `report-activity-table`, `report-activity-row-<i>`, `report-total-saved`, `report-total-published`, `report-activity-empty`
