import Callout from './Callout.tsx'
import classes from './ComposedPanel.module.css'
import TwoColumns from './TwoColumns.tsx'

export default function ComposedPanel() {
  return (
    <section className={classes.panel}>
      <p className={classes.kicker}>Local CSS Module</p>
      <TwoColumns>
        <Callout title="组件互相引用测试" tone="success">
          <p>ComposedPanel 现在通过相对路径引用了本地组件 Callout。</p>
        </Callout>
        <Callout title="组合容器" tone="info">
          <p>同时也通过同级的 ComposedPanel.module.css 管理自身样式。</p>
        </Callout>
      </TwoColumns>
    </section>
  )
}
