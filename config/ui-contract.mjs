/** Public semantic names. Implementations live in src/pages, never in this contract. */
export const UI_REFS = Object.freeze([
  'dialog.root', 'dialog.title', 'dialog.message', 'dialog.buttons', 'dialog.radios',
  'detail.applyButton', 'detail.quoteButton', 'detail.quoteSheet'
])
export const UI_ACTION_NAMES = Object.freeze([
  'open.detail', 'open.crossCityDetail', 'open.applyDialog', 'open.applyDialog.crossCity',
  'open.quoteDialog', 'choose.yes', 'choose.no', 'click.confirm', 'click.cancel', 'click.close'
])
export const UI_WRITE_ACTIONS = Object.freeze(['click.confirm'])
