'use strict';
// Vercel function for every /api/* route. All logic lives in server/shared-handler.js.
const { createHandler } = require('../server/shared-handler.js');

module.exports = createHandler({ env: process.env });
