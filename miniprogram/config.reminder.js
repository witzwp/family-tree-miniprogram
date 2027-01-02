'use strict';

let local = {};
try {
  // Optional developer-only public template ID; this file is intentionally not committed.
  // eslint-disable-next-line global-require, import/no-unresolved
  local = require('./config.reminder.local');
} catch (_) {
  local = {};
}

module.exports = {
  birthdayTemplateId: typeof local.birthdayTemplateId === 'string' ? local.birthdayTemplateId : '',
};
