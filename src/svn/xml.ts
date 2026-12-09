// A small XML reader for svn's --xml output: elements, attributes, text and entities. No DTDs,
// no namespaces, no CDATA (svn emits none).

export type XmlNode = {
  name: string
  attrs: Record<string, string>
  children: XmlNode[]
  text: string
}

const ENTITIES: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" }

export function decode(s: string): string {
  return s.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (whole, e: string) => {
    if (e[0] === '#') {
      const n = e[1] === 'x' || e[1] === 'X' ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10)
      return Number.isFinite(n) ? String.fromCodePoint(n) : whole
    }
    return ENTITIES[e] ?? whole
  })
}

export function parseXml(src: string): XmlNode {
  const root: XmlNode = { name: '#document', attrs: {}, children: [], text: '' }
  const stack: XmlNode[] = [root]
  const tag = /<(\/?)([A-Za-z_][\w.-]*)((?:\s+[\w:.-]+\s*=\s*(?:"[^"]*"|'[^']*'))*)\s*(\/?)>|<\?[\s\S]*?\?>|<!--[\s\S]*?-->/g
  const attr = /([\w:.-]+)\s*=\s*(?:"([^"]*)"|'([^']*)')/g
  let last = 0
  let m: RegExpExecArray | null
  while ((m = tag.exec(src))) {
    const top = stack[stack.length - 1]
    if (m.index > last) top.text += decode(src.slice(last, m.index))
    last = tag.lastIndex
    if (!m[2]) continue // declaration or comment
    const [, closing, name, attrText, selfClosing] = m
    if (closing) {
      if (top.name !== name) throw new Error(`xml: </${name}> closes <${top.name}>`)
      stack.pop()
      continue
    }
    const node: XmlNode = { name, attrs: {}, children: [], text: '' }
    for (const a of attrText.matchAll(attr)) node.attrs[a[1]] = decode(a[2] ?? a[3] ?? '')
    top.children.push(node)
    if (!selfClosing) stack.push(node)
  }
  if (stack.length !== 1) throw new Error(`xml: <${stack[stack.length - 1].name}> not closed`)
  return root
}

export function child(node: XmlNode | undefined, name: string): XmlNode | undefined {
  return node?.children.find((c) => c.name === name)
}

export function children(node: XmlNode | undefined, name: string): XmlNode[] {
  return node ? node.children.filter((c) => c.name === name) : []
}

/** Follows a path of element names, e.g. path(doc, 'info', 'entry', 'url'). */
export function path(node: XmlNode | undefined, ...names: string[]): XmlNode | undefined {
  let n = node
  for (const name of names) n = child(n, name)
  return n
}

export function textOf(node: XmlNode | undefined): string {
  return node ? node.text.trim() : ''
}
