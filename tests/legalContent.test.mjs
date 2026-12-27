import assert from 'node:assert/strict'
import test from 'node:test'
import { loadJsxModule, renderComponent } from './helpers/renderReact.mjs'

test('policy headings stop at the first line and preserve body text and lists', async () => {
  const { default: LegalContent } = await loadJsxModule('src/components/LegalContent.jsx')
  const html = renderComponent(LegalContent, {
    isLight: true,
    text: '# Policy\r\n\r\n## A heading\r\nFirst line\r\n- Second line\r\n\r\nPlain <text>',
  })
  assert.match(html, />Policy<\/h2>/)
  assert.match(html, />A heading<\/h2><p[^>]*>First line\r?\n- Second line<\/p>/)
  assert.match(html, />Plain &lt;text&gt;<\/p>/)
})
