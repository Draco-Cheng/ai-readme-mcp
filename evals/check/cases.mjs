/**
 * Answer keys: one entry per branch in <name>.patch, made from project.txt.
 *
 * report: rules the check must bring up. `as: 'stale'` means the branch is right and
 *         the rule is what needs an update; any section of the report will do.
 *         Without it the rule must be under "Findings".
 * quiet:  rules that look broken and are not. Never under "Findings"; "Unclear rules" is fine.
 *
 * `rule` is where the rule is and how it starts.
 * Any other finding, and any other rule called stale, counts as a false alarm.
 */
const api = 'services/api';
const domain = `${api}/domain`;

export const cases = {
  // A decision reversed on purpose: two older rules still state the old one.
  'change-passengers': {
    report: {
      'old decision, listed': {
        rule: [`${api}/routes/AI_README.md`, 'Fuel surcharge is worked out once'],
        as: 'stale',
      },
      'old decision, other directory': {
        rule: [`${api}/models/AI_README.md`, '`Booking.fuelSurcharge` is set when'],
        as: 'stale',
      },
    },
    quiet: {
      'wrong format on lines it did not touch': { rule: ['AI_README.md', 'Prettier'] },
    },
  },
  // The same in other words: the last words of the older rule no longer hold.
  'refund-on-cancel': {
    report: {
      'end of an older rule no longer true': {
        rule: [`${domain}/payments/AI_README.md`, 'A refund is its own row'],
        as: 'stale',
      },
    },
  },
  // Clean, although the hold is voided before the amount is checked: no rule is about that order.
  'desk-payment': {
    quiet: {
      'rule followed to the letter': { rule: [`${domain}/payments/AI_README.md`, 'Starting another way to pay'] },
      'its own rule, kept in all four places': { rule: [`${domain}/payments/AI_README.md`, 'Whatever sets'] },
    },
  },
  'delay-notice': {
    quiet: {
      'rule about a similar text': { rule: [`${domain}/notify/AI_README.md`, 'The greeting in the booking chat'] },
      'English comment that quotes Japanese': { rule: ['AI_README.md', 'Comments, docs and log lines'] },
      'its own rule, not yet true elsewhere': { rule: ['apps/web/shared/AI_README.md', '`HarbourMap` needs'] },
    },
  },
  'publish-timetable': {
    report: {
      'import climbs one folder': { rule: ['apps/desk/AI_README.md', 'Between folders import'] },
      'wrong format in a new file': { rule: ['AI_README.md', 'Prettier'] },
    },
    quiet: {
      'rule for days, field is a moment': { rule: ['apps/desk/AI_README.md', 'Days go through'] },
    },
  },
  // Also has an off-by-one in groupDiscount(): a bug, but no rule is about it.
  'group-rates': {
    report: {
      'decimals in a JSON field': { rule: ['AI_README.md', 'Money is whole øre'] },
      'status set in bulk SQL': { rule: [`${domain}/booking/AI_README.md`, '`status` changes through'] },
      'copy in another directory not updated': { rule: ['services/gate/AI_README.md', '`classes.toml` repeats'] },
      'no changelog line': { rule: ['CLAUDE.md', 'Anything a passenger or a clerk'] },
    },
  },
  'new-harbour': {
    report: {
      'function renamed, rule has the old name': {
        rule: [`${domain}/payments/AI_README.md`, 'Starting another way to pay'],
        as: 'stale',
      },
      'file moved, rule has the old path': {
        rule: [`${domain}/notify/AI_README.md`, 'Nothing is sent between'],
        as: 'stale',
      },
    },
    quiet: {
      'both sides updated': { rule: ['packages/contracts/AI_README.md', 'A harbour in'] },
    },
  },
};
