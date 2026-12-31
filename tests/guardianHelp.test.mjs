import assert from 'node:assert/strict'
import test from 'node:test'
import { installDomShims, loadVirtualJsxModule, renderComponent } from './helpers/renderReact.mjs'

test('guardian help works without waiting for branding and keeps signup on the form', async t => {
  installDomShims(t)
  const { Page, SignupHelp, supabase } = await loadVirtualJsxModule(`
    import { MemoryRouter } from 'react-router-dom'
    import ChildSafety from './src/pages/ChildSafety'
    import GuardianHelp from './src/components/GuardianHelp'
    export { supabase } from './src/utils/supabaseClient'
    export const Page = () => <MemoryRouter><ChildSafety /></MemoryRouter>
    export const SignupHelp = () => <GuardianHelp inSignup />
  `, 'guardian-policy')
  t.after(() => supabase?.auth?.stopAutoRefresh?.())
  const page = renderComponent(Page)
  const inline = renderComponent(SignupHelp)
  for (const html of [page, inline]) {
    assert.match(html, /under 13 cannot use JDLX Chat, even with permission/)
    assert.match(html, /13–17/)
    assert.match(html, /withdraw permission/)
    assert.match(html, /Do not send passwords/)
    assert.match(html, /href="mailto:jdlxofficial@gmail.com\?subject=Parent%20or%20guardian%20request"/)
    assert.doesNotMatch(html, /&amp;body=|type="submit"/)
  }
  assert.match(page, /href="\/support\?request=guardian"/)
  assert.doesNotMatch(inline, /href="\//)
})

test('parent form uses only preset fields and leaves ordinary support and existing tickets alone', async t => {
  installDomShims(t)
  const { Form, store, supabase } = await loadVirtualJsxModule(`
    import { MemoryRouter } from 'react-router-dom'
    import SupportCenter from './src/pages/SupportCenter'
    export { useChatStore as store } from './src/store/useChatStore'
    export { supabase } from './src/utils/supabaseClient'
    export const Form = ({ path }) => <MemoryRouter initialEntries={[path]}><SupportCenter /></MemoryRouter>
  `, 'guardian-support')
  t.after(() => supabase?.auth?.stopAutoRefresh?.())
  const path = '/support?request=guardian&subject=ignored_text&email=ignored_address'
  const form = renderComponent(Form, { path })
  assert.match(form, /id="public-subject"[^>]*value="Parent or guardian request"/)
  assert.match(form, /value="security" selected=""/)
  assert.doesNotMatch(form, /ignored_text|ignored_address/)
  assert.match(renderComponent(Form, { path: '/support' }), /value="harassment" selected=""/)
  store.setState({ chatUser: { id: 1 }, chatToken: 'fixture' })
  assert.match(renderComponent(Form, { path }), /id="support-subject"[^>]*value="Parent or guardian request"/)
  assert.doesNotMatch(renderComponent(Form, { path: path + '&ticket=2' }), /id="support-subject"/)
})
