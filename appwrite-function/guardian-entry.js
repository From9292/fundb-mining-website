'use strict';

// Entry point for the isolated FundB Guardian v2 staging function (v2.3 live voice refresh).
// Configure the separate Guardian staging Function to use this file.
// The existing FundB Rewards API must continue using index.js.
module.exports = require('./guardian-v2/index.js');
