import Button from '$:/core/ui/components/Button.tsx'
import classes from '$:/core/ui/Sidebar.module.css'
import {useTranslation} from 'react-i18next'

export default function Sidebar() {
  const {t} = useTranslation()
  return (
    <aside className={classes.root}>
      <div className={classes.header}>
        <div className={classes.brand}>
          <span className={classes.brandMark}>L</span>
        </div>
        <Button>{t('newEntry')}</Button>
        <Button>{t('newComponent')}</Button>
      </div>
    </aside>
  )
}