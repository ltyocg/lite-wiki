import {useTranslation} from 'react-i18next'
import {SUPPORTED_LANGUAGES, type SupportedLanguage} from '../../../core/i18n.ts'
import {adoptStyleSheets} from '../../../core/style-registry.ts'
import {THEME_MODES, type ThemeMode} from '../../../core/theme.ts'
import {getMonogram} from '../lib/wiki-content.ts'
import {getLanguageLabel, getThemeModeLabel} from '../lib/wiki-format.ts'
import type {WorkspaceViewMode} from '../types.ts'
import entryCardStyles from './EntryCard.css' with {type: 'css'}
import workspaceHeaderStyles from './WorkspaceHeader.css' with {type: 'css'}

adoptStyleSheets([entryCardStyles, workspaceHeaderStyles], 'components')

type WorkspaceHeaderProps = {
  currentWorkspaceTitle: string | null
  documentCount: number
  filteredDocumentCount: number
  language: SupportedLanguage
  query: string
  siteTitle: string
  themeMode: ThemeMode
  workspaceViewMode: WorkspaceViewMode
  onCreateDocument: () => void
  onLanguageChange: (language: SupportedLanguage) => void
  onQueryClear: () => void
  onQueryChange: (value: string) => void
  onThemeModeChange: (themeMode: ThemeMode) => void
  onWorkspaceViewModeChange: (mode: WorkspaceViewMode) => void
}

type HeaderSelectFieldProps = {
  className: string
  label: string
  options: Array<{label: string, value: string}>
  value: string
  onChange: (value: string) => void
}

export function WorkspaceHeader({
  currentWorkspaceTitle,
  documentCount,
  filteredDocumentCount,
  language,
  query,
  siteTitle,
  themeMode,
  workspaceViewMode,
  onCreateDocument,
  onLanguageChange,
  onQueryClear,
  onQueryChange,
  onThemeModeChange,
  onWorkspaceViewModeChange,
}: WorkspaceHeaderProps) {
  const {t} = useTranslation()
  const languageOptions = SUPPORTED_LANGUAGES.map((languageOption) => ({
    value: languageOption,
    label: getLanguageLabel(t, languageOption),
  }))
  const themeModeOptions = THEME_MODES.map((themeModeOption) => ({
    value: themeModeOption,
    label: getThemeModeLabel(t, themeModeOption),
  }))
  const hasQuery = query.trim() !== ''
  const statusLabel = hasQuery
    ? `${filteredDocumentCount}/${documentCount}`
    : currentWorkspaceTitle ?? t('documentCount', {count: documentCount})

  return (
    <header className="workspace-header" data-view-mode={workspaceViewMode}>
      <div className="workspace-brand">
        <span className="workspace-brand-mark">{getMonogram(siteTitle)}</span>
        <div className="workspace-brand-copy">
          <strong>{t('appTitle', {defaultValue: siteTitle})}</strong>
        </div>
      </div>

      <div className="workspace-toolbar-search">
        <div className="workspace-search-shell">
          <span className="workspace-search-icon">/</span>
          <input
            value={query}
            onChange={(event) => {
              onQueryChange(event.target.value)
            }}
            placeholder={t('searchPlaceholder')}
            aria-label={t('searchEntries')}
          />
          {hasQuery ? (
            <button
              type="button"
              className="workspace-search-clear"
              aria-label={t('clearSearch')}
              onClick={onQueryClear}
            >
              ×
            </button>
          ) : null}
        </div>
      </div>

      <div className="workspace-toolbar-actions">
        <span className="workspace-summary-chip workspace-summary-chip-title">{statusLabel}</span>
        <button type="button" className="toolbar-button toolbar-button-primary workspace-create-button" onClick={onCreateDocument}>
          + {t('newEntry')}
        </button>
        <div className="view-switch" role="tablist" aria-label={t('workspaceViewLabel')}>
          <button
            type="button"
            className="view-switch-button"
            role="tab"
            aria-selected={workspaceViewMode === 'stacked'}
            data-active={workspaceViewMode === 'stacked' ? 'true' : 'false'}
            onClick={() => onWorkspaceViewModeChange('stacked')}
          >
            {t('workspaceViewStacked')}
          </button>
          <button
            type="button"
            className="view-switch-button"
            role="tab"
            aria-selected={workspaceViewMode === 'tabs'}
            data-active={workspaceViewMode === 'tabs' ? 'true' : 'false'}
            onClick={() => onWorkspaceViewModeChange('tabs')}
          >
            {t('workspaceViewTabs')}
          </button>
        </div>
        <details className="workspace-settings">
          <summary className="toolbar-button workspace-settings-trigger" aria-label={t('settingsLabel')}>···</summary>
          <div className="workspace-settings-panel">
            <HeaderSelectField
              className="workspace-select-field workspace-settings-field"
              label={t('languageLabel')}
              options={languageOptions}
              value={language}
              onChange={(value) => onLanguageChange(value as SupportedLanguage)}
            />
            <HeaderSelectField
              className="workspace-select-field workspace-settings-field"
              label={t('themeLabel')}
              options={themeModeOptions}
              value={themeMode}
              onChange={(value) => onThemeModeChange(value as ThemeMode)}
            />
          </div>
        </details>
      </div>
    </header>
  )
}

function HeaderSelectField({className, label, options, value, onChange}: HeaderSelectFieldProps) {
  return (
    <label className={className}>
      <span>{label}</span>
      <select
        value={value}
        onChange={(event) => {
          onChange(event.target.value)
        }}
      >
        {options.map((option) => (
          <option key={option.value} value={option.value}>
            {option.label}
          </option>
        ))}
      </select>
    </label>
  )
}
