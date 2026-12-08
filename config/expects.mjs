/**
 * 声明式界面断言的谓词注册表（`ui.expect` 的唯一取值域）。
 *
 * 为什么单独放 config：谓词名是**用例表里出现的词**，属于口径而非实现；
 * 实现分支在 src/capabilities/oracles/ui/expect.ts，两者由
 * `npm run oracle:selftest` 做闭包校验（注册了没实现、实现了没注册都会失败）。
 *
 * `value` 表示该谓词是否需要额外取值：
 *   false → 只给 ref；
 *   true  → 必须给 value（数量/文本/属性）；
 *   'object' → value 是结构体（attrEquals 需要 { name, value }）。
 */
export const EXPECT_PREDICATES = {
  visible: { value: false, summary: '元素可见' },
  hidden: { value: false, summary: '元素不可见或不存在' },
  textEquals: { value: true, summary: '文本等于（忽略空白差异）' },
  textContains: { value: true, summary: '文本包含' },
  textNonEmpty: { value: false, summary: '文本非空' },
  count: { value: true, summary: '元素数量精确等于' },
  countGte: { value: true, summary: '元素数量大于等于' },
  enabled: { value: false, summary: '可点击/可编辑' },
  disabled: { value: false, summary: '禁用' },
  attrEquals: { value: 'object', summary: '属性等于，value 形如 { name, value }' },
  urlContains: { value: true, summary: '当前地址包含（ref 固定写 @page）' },
  urlEquals: { value: true, summary: '当前路径等于（ref 固定写 @page，value 只写 pathname）' },
  hasText: { value: true, summary: '内部文本包含（不要求唯一）' }
}

/** `ui.expect` 允许的 ref 前缀；@page 是伪元素，代表「当前页面」本身 */
export const PAGE_REF = '@page'