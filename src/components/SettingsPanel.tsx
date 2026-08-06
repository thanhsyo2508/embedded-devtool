import { useEffect, useState } from 'react'
import { invoke } from '@tauri-apps/api/core'
import { getVersion } from '@tauri-apps/api/app'
import { open, save } from '@tauri-apps/plugin-dialog'
import { openUrl } from '@tauri-apps/plugin-opener'
import { useTranslation } from 'react-i18next'
import {
  MAX_LINES_OPTIONS,
  PLOT_MAX_POINTS_OPTIONS,
  UI_SCALE_MAX,
  UI_SCALE_MIN,
  UI_SCALE_STEP,
  useSettingsStore,
  type Encoding,
  type FontSize,
  type Language,
  type NewlineMode,
  type Theme,
} from '../state/settingsStore'
import { useUpdateStore } from '../state/updateStore'
import { buildConfigBundle, importConfigBundle, type ConfigBundle } from '../lib/configBundle'
import { SHORTCUTS } from '../lib/shortcuts'
import { BookOpenIcon, GearIcon, MessageIcon, RefreshIcon, XIcon } from './icons'
import { CopyButton } from './CopyButton'
import { HelpGuide } from './HelpGuide'

const REPO_URL = 'https://github.com/thanhsyo2508/embedded-devtool'

// A small curated palette for one-click accents; the color input beside
// them covers anything else. Default (follow theme) is a separate swatch.
const ACCENT_PRESETS = ['#c4472b', '#2b6cb0', '#2f855a', '#805ad5', '#b7791f', '#c53081']

export function SettingsPanel({ onClose }: { onClose: () => void }) {
  const { t } = useTranslation()
  const settings = useSettingsStore()
  const [showGuide, setShowGuide] = useState(false)
  const [appVersion, setAppVersion] = useState<string | null>(null)
  // Local draft for the UI-scale number input — a controlled input bound to
  // the clamped store value would refuse to show "10" or "1" while typing
  // "105", so the field edits a string and commits (clamped) on blur/Enter.
  const [uiScaleDraft, setUiScaleDraft] = useState(String(settings.uiScale))
  const updateStatus = useUpdateStore((s) => s.status)
  const updateVersion = useUpdateStore((s) => s.version)
  const updateBody = useUpdateStore((s) => s.body)
  const updateProgress = useUpdateStore((s) => s.progress)
  const updateError = useUpdateStore((s) => s.error)
  const checkForUpdate = useUpdateStore((s) => s.checkForUpdate)
  const installAndRelaunch = useUpdateStore((s) => s.installAndRelaunch)

  useEffect(() => {
    void getVersion().then(setAppVersion)
  }, [])

  const handleKeepAwakeChange = (checked: boolean) => {
    settings.setKeepAwake(checked)
    void invoke('set_keep_awake', { enabled: checked }).catch(() => {
      // best-effort — not every OS/build supports every inhibition mode
    })
  }

  // M3-T2.8: prefills the GitHub issue form's `version`/`os` fields (matched
  // by their form field ids) via query params, so a report already carries
  // the info a maintainer would otherwise have to ask for.
  const handleSendFeedback = async () => {
    const version = await getVersion().catch(() => 'unknown')
    const params = new URLSearchParams({
      template: 'bug_report.yml',
      version,
      os: navigator.userAgent,
    })
    void openUrl(`${REPO_URL}/issues/new?${params.toString()}`)
  }

  // Every saved library (connection profiles, scripts, plugins,
  // quick-command profiles, filter/trigger presets) in one file — for
  // backing up this machine's setup or handing it to a teammate.
  // Deliberately excludes personal prefs and auto-tracked history, see
  // configBundle.ts.
  const handleExportConfig = async () => {
    const path = await save({
      defaultPath: 'edt-config.json',
      filters: [{ name: 'EDT Config', extensions: ['json'] }],
    })
    if (!path) return
    try {
      await invoke('write_text_file', {
        path,
        contents: JSON.stringify(buildConfigBundle(), null, 2),
      })
    } catch (err) {
      window.alert(t('settings.backup.exportError', { error: String(err) }))
    }
  }

  const handleImportConfig = async () => {
    const path = await open({
      filters: [{ name: 'EDT Config', extensions: ['json'] }],
      multiple: false,
    })
    if (!path || Array.isArray(path)) return
    try {
      const contents = await invoke<string>('read_text_file', { path })
      const bundle = JSON.parse(contents) as ConfigBundle
      const summary = importConfigBundle(bundle)
      const count = Object.values(summary).reduce((a, b) => a + b, 0)
      window.alert(t('settings.backup.importSuccess', { count }))
    } catch (err) {
      window.alert(t('settings.backup.importError', { error: String(err) }))
    }
  }

  return (
    <div className="settings-overlay" onClick={onClose}>
      <div className="settings-panel" onClick={(e) => e.stopPropagation()}>
        <div className="settings-header">
          <span className="settings-title">
            <GearIcon /> {t('settings.title')}
          </span>
          <button
            type="button"
            className="icon-button"
            aria-label={t('settings.closeAriaLabel')}
            onClick={onClose}
          >
            <XIcon />
          </button>
        </div>

        <div className="settings-section-title">{t('settings.section.general')}</div>
        <div className="settings-row">
          <span>{t('settings.language')}</span>
          <select
            value={settings.language}
            onChange={(e) => settings.setLanguage(e.target.value as Language)}
          >
            <option value="en">{t('settings.languageEnglish')}</option>
            <option value="vi">{t('settings.languageVietnamese')}</option>
          </select>
        </div>

        <div className="settings-row">
          <span>{t('settings.encoding')}</span>
          <select
            value={settings.encoding}
            onChange={(e) => settings.setEncoding(e.target.value as Encoding)}
          >
            <option value="utf-8">UTF-8</option>
            <option value="ascii">ASCII</option>
          </select>
        </div>

        <div className="settings-row">
          <span>{t('settings.bufferSizeLines')}</span>
          <select
            value={settings.maxLinesPerTab}
            onChange={(e) => settings.setMaxLinesPerTab(Number(e.target.value))}
          >
            {MAX_LINES_OPTIONS.map((n) => (
              <option key={n} value={n}>
                {n.toLocaleString()}
              </option>
            ))}
          </select>
        </div>

        <div className="settings-row">
          <span>{t('settings.bufferSizePlotter')}</span>
          <select
            value={settings.plotMaxPoints}
            onChange={(e) => settings.setPlotMaxPoints(Number(e.target.value))}
          >
            {PLOT_MAX_POINTS_OPTIONS.map((n) => (
              <option key={n} value={n}>
                {n.toLocaleString()}
              </option>
            ))}
          </select>
        </div>

        <div className="settings-row">
          <span>{t('settings.newline')}</span>
          <div className="seg">
            {(['crlf', 'cr', 'lf'] as NewlineMode[]).map((mode) => (
              <span
                key={mode}
                className={settings.newline === mode ? 'on' : ''}
                onClick={() => settings.setNewline(mode)}
              >
                {mode === 'crlf' ? '\\r\\n' : mode === 'cr' ? '\\r' : '\\n'}
              </span>
            ))}
          </div>
        </div>

        <div className="settings-row">
          <span>{t('settings.fontSize')}</span>
          <div className="seg">
            {(['small', 'medium', 'large'] as FontSize[]).map((size) => (
              <span
                key={size}
                className={settings.fontSize === size ? 'on' : ''}
                onClick={() => settings.setFontSize(size)}
              >
                A
              </span>
            ))}
          </div>
        </div>

        <div className="settings-row">
          <span title={t('settings.uiScaleHint')}>{t('settings.uiScale')}</span>
          <div className="ui-scale-control">
            <input
              type="range"
              min={UI_SCALE_MIN}
              max={UI_SCALE_MAX}
              step={UI_SCALE_STEP}
              value={settings.uiScale}
              onChange={(e) => {
                settings.setUiScale(Number(e.target.value))
                setUiScaleDraft(e.target.value)
              }}
            />
            <input
              type="number"
              className={`ui-scale-input ${Number(uiScaleDraft) < UI_SCALE_MIN || Number(uiScaleDraft) > UI_SCALE_MAX ? 'invalid' : ''}`}
              min={UI_SCALE_MIN}
              max={UI_SCALE_MAX}
              step={UI_SCALE_STEP}
              value={uiScaleDraft}
              title={t('settings.uiScaleHint')}
              aria-label={t('settings.uiScale')}
              onChange={(e) => setUiScaleDraft(e.target.value)}
              onBlur={() => {
                settings.setUiScale(Number(uiScaleDraft))
                setUiScaleDraft(String(settings.uiScale))
              }}
              onKeyDown={(e) => {
                if (e.key === 'Enter') {
                  settings.setUiScale(Number(uiScaleDraft))
                  setUiScaleDraft(String(settings.uiScale))
                }
              }}
            />
            <span className="ui-scale-suffix">%</span>
          </div>
        </div>

        <div className="settings-row">
          <span>{t('settings.keepAwake')}</span>
          <label className="switch">
            <input
              type="checkbox"
              checked={settings.keepAwake}
              onChange={(e) => handleKeepAwakeChange(e.target.checked)}
            />
            <span className="switch-track" />
          </label>
        </div>

        <hr className="settings-divider" />

        <div className="settings-section-title">{t('settings.section.advanced')}</div>
        <div className="settings-row">
          <span>{t('settings.restApi.title')}</span>
          <label className="switch">
            <input
              type="checkbox"
              checked={settings.restApiEnabled}
              onChange={(e) => settings.setRestApiEnabled(e.target.checked)}
            />
            <span className="switch-track" />
          </label>
        </div>
        {settings.restApiEnabled && (
          <>
            <p className="ota-hint">{t('settings.restApi.hint')}</p>
            <div className="settings-row">
              <span>{t('settings.restApi.port')}</span>
              <input
                type="number"
                className="rest-api-port"
                value={settings.restApiPort}
                onChange={(e) => settings.setRestApiPort(Number(e.target.value))}
              />
            </div>
            <div className="settings-row">
              <span>{t('settings.restApi.token')}</span>
              <div className="field-row">
                <input className="mono rest-api-token" value={settings.restApiToken} readOnly />
                <CopyButton
                  getText={() => settings.restApiToken}
                  title={t('settings.restApi.copyToken')}
                />
                <button
                  type="button"
                  className="icon-button"
                  title={t('settings.restApi.regenerateToken')}
                  onClick={() => {
                    if (window.confirm(t('settings.restApi.regenerateConfirm'))) {
                      settings.regenerateRestApiToken()
                    }
                  }}
                >
                  <RefreshIcon />
                </button>
              </div>
            </div>
            <p className="rest-api-base-url mono">http://127.0.0.1:{settings.restApiPort}/api/v1</p>
          </>
        )}

        <hr className="settings-divider" />

        <div className="settings-section-title">{t('settings.section.flashLock')}</div>
        <div className="settings-row">
          <span>{t('settings.flashLock.title')}</span>
          <label className="switch">
            <input
              type="checkbox"
              checked={settings.flashLockEnabled}
              onChange={(e) => settings.setFlashLockEnabled(e.target.checked)}
            />
            <span className="switch-track" />
          </label>
        </div>
        {settings.flashLockEnabled && (
          <>
            <p className="ota-hint">{t('settings.flashLock.hint')}</p>
            <div className="settings-row">
              <span>{t('settings.flashLock.pin')}</span>
              <input
                type="password"
                className="rest-api-port"
                value={settings.flashLockPin}
                onChange={(e) => settings.setFlashLockPin(e.target.value)}
              />
            </div>
          </>
        )}

        <hr className="settings-divider" />

        <div className="settings-section-title">{t('settings.section.backup')}</div>
        <p className="ota-hint">{t('settings.backup.hint')}</p>
        <div className="flash-actions">
          <button type="button" onClick={() => void handleExportConfig()}>
            {t('settings.backup.export')}
          </button>
          <button type="button" onClick={() => void handleImportConfig()}>
            {t('settings.backup.import')}
          </button>
        </div>

        <hr className="settings-divider" />

        <div className="settings-section-title">{t('settings.section.appearance')}</div>
        <div className="settings-row">
          <span>{t('settings.personalization')}</span>
          <div className="seg">
            {(['system', 'dark', 'light'] as Theme[]).map((theme) => (
              <span
                key={theme}
                className={settings.theme === theme ? 'on' : ''}
                onClick={() => settings.setTheme(theme)}
              >
                {t(`settings.theme.${theme}`)}
              </span>
            ))}
          </div>
        </div>

        <div className="settings-row">
          <span>{t('settings.accentColor')}</span>
          <div className="accent-picker">
            <button
              type="button"
              className={`accent-swatch accent-default ${settings.accentColor === '' ? 'on' : ''}`}
              title={t('settings.accentDefault')}
              onClick={() => settings.setAccentColor('')}
            />
            {ACCENT_PRESETS.map((color) => (
              <button
                key={color}
                type="button"
                className={`accent-swatch ${settings.accentColor === color ? 'on' : ''}`}
                style={{ background: color }}
                title={color}
                onClick={() => settings.setAccentColor(color)}
              />
            ))}
            <input
              type="color"
              className="accent-custom"
              value={settings.accentColor || '#c4472b'}
              title={t('settings.accentCustom')}
              onChange={(e) => settings.setAccentColor(e.target.value)}
            />
          </div>
        </div>

        <hr className="settings-divider" />

        <div className="settings-section-title">{t('settings.section.help')}</div>
        <div className="settings-row">
          <span>{t('settings.feedback')}</span>
          <button
            type="button"
            className="feedback-button"
            onClick={() => void handleSendFeedback()}
          >
            <MessageIcon /> {t('settings.sendFeedback')}
          </button>
        </div>
        <div className="settings-row">
          <span>{t('settings.userGuide')}</span>
          <button type="button" className="feedback-button" onClick={() => setShowGuide(true)}>
            <BookOpenIcon /> {t('settings.openGuide')}
          </button>
        </div>

        <hr className="settings-divider" />

        <div className="settings-section-title">{t('settings.section.about')}</div>
        <div className="settings-row">
          <span>{t('settings.appVersion')}</span>
          <span className="mono">{appVersion ?? '…'}</span>
        </div>
        <div className="settings-row">
          <span>
            {updateStatus === 'checking'
              ? t('settings.update.checking')
              : updateStatus === 'up-to-date'
                ? t('settings.update.upToDate')
                : updateStatus === 'available'
                  ? t('settings.update.available', { version: updateVersion })
                  : updateStatus === 'downloading'
                    ? t('settings.update.downloading', { progress: updateProgress })
                    : updateStatus === 'ready'
                      ? t('settings.update.restarting')
                      : t('settings.update.title')}
          </span>
          <button
            type="button"
            className="feedback-button"
            disabled={updateStatus === 'checking' || updateStatus === 'downloading'}
            onClick={() => void checkForUpdate()}
          >
            <RefreshIcon /> {t('settings.update.checkForUpdates')}
          </button>
        </div>
        {updateStatus === 'available' && (
          <>
            {updateBody && <p className="update-notes">{updateBody}</p>}
            <button
              type="button"
              className="connect-button"
              onClick={() => void installAndRelaunch()}
            >
              {t('settings.update.installAndRestart')}
            </button>
          </>
        )}
        {updateStatus === 'error' && <p className="connect-error">{updateError}</p>}

        <hr className="settings-divider" />

        <div className="shortcuts-list">
          <div className="shortcuts-title">{t('settings.shortcutsTitle')}</div>
          {SHORTCUTS.map((shortcut) => (
            <div key={shortcut.keys} className="shortcut-row">
              <kbd>{shortcut.keys}</kbd>
              <span>{t(shortcut.labelKey)}</span>
            </div>
          ))}
        </div>
      </div>
      {showGuide && <HelpGuide onClose={() => setShowGuide(false)} />}
    </div>
  )
}
