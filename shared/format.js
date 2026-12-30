const ESCAPES = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };
export const esc = text => String(text ?? '').replace(/[&<>"']/g, char => ESCAPES[char]);
export const num = value => Number(value).toLocaleString('nl-BE', { maximumFractionDigits: 2 });
export const parseNum = text => Number(String(text).replace(',', '.'));
