import {adoptStyleSheet} from '$:/core/style-registry.ts'
import Header from '$:/core/ui/Header.tsx'
import stylesheet from './layout.css' with {type: 'css'}

adoptStyleSheet(stylesheet, 'base')
export default function RootLayout() {
  return (
    <main className="lw-layout">
      <Header className="lw-header"/>
      <div>
        <aside>123</aside>
        <section>123</section>
      </div>
    </main>
  )
}