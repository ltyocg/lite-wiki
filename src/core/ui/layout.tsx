import stylesheet from './layout.css' with {type: 'css'}

document.adoptedStyleSheets.push(stylesheet)
export default function RootLayout() {
  return (
    <main className="lw-layout">
      <nav className="lw-sidebar-container">123</nav>
      <div className="lw-content">123</div>
    </main>
  )
}
