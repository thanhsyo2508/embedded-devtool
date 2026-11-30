import { memo, useCallback, useEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useTabsStore, type LineEnding, type TabState } from '../state/tabsStore'
import { useQuickCommandProfilesStore, type QuickCommand } from '../state/quickCommandProfilesStore'
import { parseHex } from '../lib/hex'
import { handleJsonTextareaKeyDown } from '../lib/jsonTextareaKeys'
import {
  findQuickCommandPlaceholders,
  isValidQuickCommandJson,
  isValidQuickCommandJsonTemplate,
  substituteQuickCommandParameters,
} from '../lib/quickCommandTemplate'
import { PlusIcon, RowsIcon, TrashIcon } from './icons'

function newCommandId(): string {
  return `${Date.now()}-${Math.random().toString(36).slice(2)}`
}

const QUICK_COMMAND_DRAG_TYPE = 'application/x-edt-quick-command'

function isValidJson(text: string): boolean {
  try {
    JSON.parse(text)
    return true
  } catch {
    return false
  }
}

function looksLikeJson(text: string): boolean {
  const trimmed = text.trim()
  return (trimmed.startsWith('{') || trimmed.startsWith('[')) && isValidJson(trimmed)
}

/** Pretty-prints for editing; returns the input unchanged if it isn't
 * valid JSON (e.g. while the user is still mid-edit). */
function prettyJson(text: string): string {
  try {
    return JSON.stringify(JSON.parse(text), null, 2)
  } catch {
    return text
  }
}

/** Compacts to one line for storage/sending — a quick command is sent as a
 * single write with one trailing line ending, so embedded newlines from
 * pretty-printing would fragment it for any device reading line-by-line. */
function minifyJson(text: string): string {
  try {
    return JSON.stringify(JSON.parse(text))
  } catch {
    return text
  }
}

const quickCommandDraftValues = new Map<string, Record<string, string>>()

function readQuickCommandValues(cmd: QuickCommand, keys: string[]): Record<string, string> {
  const draft = quickCommandDraftValues.get(cmd.id)
  return Object.fromEntries(
    keys.map((key) => [key, draft?.[key] ?? cmd.parameterValues?.[key] ?? '']),
  )
}

// A single always-visible, single-row strip (not a togglable side panel like
// Filters/Triggers) — the point of a "quick" command is one click to fire
// it, so it stays in view. Kept to one compact row (horizontally scrolling,
// not wrapping) so it doesn't eat vertical space the way a full editable
// list (à la FilterBar) would once a profile has more than a few commands.
const QuickCommandChip = memo(function QuickCommandChip({
  cmd,
  disabled,
  draggingCommandId,
  dropTargetCommandId,
  onCommandDragStart,
  onCommandDragOver,
  onCommandDrop,
  onCommandDragEnd,
  onRun,
  onEdit,
  onRemove,
  wrapped,
  t,
}: {
  cmd: QuickCommand
  disabled: boolean
  draggingCommandId: string | null
  dropTargetCommandId: string | null
  onCommandDragStart: (commandId: string) => void
  onCommandDragOver: (commandId: string) => void
  onCommandDrop: (sourceId: string, targetId: string) => void
  onCommandDragEnd: () => void
  onRun: (values: Record<string, string>) => void
  onEdit: () => void
  onRemove: () => void
  wrapped: boolean
  t: ReturnType<typeof useTranslation>['t']
}) {
  const keys = cmd.isHex ? [] : findQuickCommandPlaceholders(cmd.text)
  const [values, setValues] = useState<Record<string, string>>(() =>
    readQuickCommandValues(cmd, keys),
  )
  const run = () => onRun(values)
  const isDragging = draggingCommandId === cmd.id
  const isDropTarget = dropTargetCommandId === cmd.id && !isDragging
  return (
    <div
      className={`quick-command-chip ${disabled ? 'disabled' : ''} ${isDragging ? 'dragging' : ''} ${isDropTarget ? 'drop-target' : ''}`}
      draggable
      onDragStart={(event) => {
        event.stopPropagation()
        event.dataTransfer.clearData()
        event.dataTransfer.setData(QUICK_COMMAND_DRAG_TYPE, cmd.id)
        event.dataTransfer.effectAllowed = 'move'
        onCommandDragStart(cmd.id)
      }}
      onDragOver={(event) => {
        if (!draggingCommandId || draggingCommandId === cmd.id) return
        event.preventDefault()
        event.stopPropagation()
        event.dataTransfer.dropEffect = 'move'
        onCommandDragOver(cmd.id)
      }}
      onDrop={(event) => {
        event.preventDefault()
        event.stopPropagation()
        const sourceId = event.dataTransfer.getData(QUICK_COMMAND_DRAG_TYPE)
        if (sourceId) onCommandDrop(sourceId, cmd.id)
        onCommandDragEnd()
      }}
      onDragEnd={(event) => {
        event.stopPropagation()
        onCommandDragEnd()
      }}
    >
      <button type="button" className="quick-command-label" disabled={disabled} onClick={run}>
        {cmd.label || cmd.text}
      </button>
      {keys.map((key) => (
        <InlineParameterInput
          key={key}
          commandId={cmd.id}
          name={key}
          storedValue={cmd.parameterValues?.[key] ?? ''}
          disabled={disabled}
          onSubmit={run}
          onChange={(value) => {
            setValues((current) => {
              const next = { ...current, [key]: value }
              quickCommandDraftValues.set(cmd.id, next)
              return next
            })
          }}
        />
      ))}
      {wrapped && (
        <span className="quick-command-detail">
          {cmd.label && <span className="quick-command-text">{cmd.text}</span>}
          {cmd.isHex && <span className="quick-command-badge">{t('send.hex')}</span>}
          {cmd.lineEnding && (
            <span className="quick-command-badge">{cmd.lineEnding.toUpperCase()}</span>
          )}
        </span>
      )}
      <button
        type="button"
        className="quick-command-edit"
        aria-label={t('quickCommands.editCommand')}
        onClick={onEdit}
      >
        ✎
      </button>
      <button
        type="button"
        className="quick-command-remove"
        aria-label={t('quickCommands.removeCommand')}
        onClick={onRemove}
      >
        ×
      </button>
    </div>
  )
})

const InlineParameterInput = memo(function InlineParameterInput({
  commandId,
  name,
  storedValue,
  disabled,
  onSubmit,
  onChange,
}: {
  commandId: string
  name: string
  storedValue: string
  disabled: boolean
  onSubmit: () => void
  onChange: (value: string) => void
}) {
  const [value, setValue] = useState(storedValue)
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null)
  const latest = useRef(value)

  const persist = useCallback(
    (next: string) => {
      const store = useQuickCommandProfilesStore.getState()
      const profile = store.items.find((item) =>
        item.commands.some((command) => command.id === commandId),
      )
      const command = profile?.commands.find((item) => item.id === commandId)
      if (profile && command && command.parameterValues?.[name] !== next) {
        store.save(profile.name, {
          commands: profile.commands.map((item) =>
            item.id === commandId
              ? { ...item, parameterValues: { ...item.parameterValues, [name]: next } }
              : item,
          ),
        })
      }
    },
    [commandId, name],
  )
  const commit = () => {
    if (timer.current) clearTimeout(timer.current)
    timer.current = null
    persist(latest.current)
  }

  useEffect(() => {
    latest.current = value
  }, [value])

  useEffect(() => {
    if (!timer.current) setValue(storedValue)
  }, [storedValue])

  return (
    <label className="quick-command-inline-parameter">
      <span>{name}</span>
      <input
        type="text"
        aria-label={name}
        value={value}
        disabled={disabled}
        onClick={(event) => event.stopPropagation()}
        onKeyDown={(event) => {
          event.stopPropagation()
          if (event.key === 'Enter') {
            event.preventDefault()
            commit()
            onSubmit()
          }
        }}
        onBlur={commit}
        onChange={(event) => {
          const next = event.target.value
          latest.current = next
          setValue(next)
          onChange(next)
          if (timer.current) clearTimeout(timer.current)
          timer.current = setTimeout(commit, 500)
        }}
      />
    </label>
  )
})

export function QuickCommandsBar({ tab }: { tab: TabState }) {
  const { t } = useTranslation()
  const profiles = useQuickCommandProfilesStore((s) => s.items)
  const saveProfile = useQuickCommandProfilesStore((s) => s.save)
  const deleteProfile = useQuickCommandProfilesStore((s) => s.remove)
  const setQuickCommandProfile = useTabsStore((s) => s.setQuickCommandProfile)
  const send = useTabsStore((s) => s.send)
  const sendBytes = useTabsStore((s) => s.sendBytes)

  const [adding, setAdding] = useState(false)
  const [editingId, setEditingId] = useState<string | null>(null)
  const [formLabel, setFormLabel] = useState('')
  const [formText, setFormText] = useState('')
  const [formHex, setFormHex] = useState(false)
  const [formJson, setFormJson] = useState(false)
  const [formLineEnding, setFormLineEnding] = useState<LineEnding | ''>('')
  const [formParameterValues, setFormParameterValues] = useState<Record<string, string>>({})
  const [wrapped, setWrapped] = useState(false)
  const [draggingCommandId, setDraggingCommandId] = useState<string | null>(null)
  const [dropTargetCommandId, setDropTargetCommandId] = useState<string | null>(null)

  const profile = profiles.find((p) => p.id === tab.quickCommandProfileId) ?? null

  const formHexInvalid = formHex && parseHex(formText) === null
  const formParameterKeys = formHex ? [] : findQuickCommandPlaceholders(formText)
  const formParameterValuesWithDefaults = Object.fromEntries(
    formParameterKeys.map((key) => [key, formParameterValues[key] ?? '']),
  )
  const formJsonInvalid =
    formJson &&
    formText.trim().length > 0 &&
    !isValidJson(formText) &&
    !isValidQuickCommandJsonTemplate(formText)
  const runCommand = (cmd: QuickCommand, values: Record<string, string>) => {
    if (tab.status !== 'open') return
    const text = substituteQuickCommandParameters(cmd.text, values)
    const isJson = cmd.isJson ?? isValidQuickCommandJsonTemplate(cmd.text)
    if (isJson && !isValidQuickCommandJson(cmd.text, values)) {
      window.alert(t('quickCommands.invalidCommandAfterSubstitution'))
      return
    }
    if (cmd.isHex) {
      const bytes = parseHex(text)
      if (bytes && bytes.length > 0) void sendBytes(tab.id, bytes, text, true, cmd.lineEnding)
    } else if (text.length > 0) {
      void send(tab.id, text, cmd.lineEnding)
    }
  }

  const persistCommands = (commands: QuickCommand[]) => {
    if (!profile) return
    saveProfile(profile.name, { commands })
  }

  const reorderCommand = (sourceId: string, targetId: string) => {
    if (!profile || sourceId === targetId) return
    const commands = [...profile.commands]
    const sourceIndex = commands.findIndex((command) => command.id === sourceId)
    const targetIndex = commands.findIndex((command) => command.id === targetId)
    if (sourceIndex < 0 || targetIndex < 0) return
    const [movedCommand] = commands.splice(sourceIndex, 1)
    const insertionIndex = sourceIndex < targetIndex ? targetIndex - 1 : targetIndex
    commands.splice(insertionIndex, 0, movedCommand)
    persistCommands(commands)
  }

  const handleNewProfile = () => {
    const name = window.prompt(t('quickCommands.newProfilePrompt'))
    if (!name) return
    saveProfile(name, { commands: [] })
    const created = useQuickCommandProfilesStore.getState().items.find((p) => p.name === name)
    if (created) setQuickCommandProfile(tab.id, created.id)
  }

  const handleDeleteProfile = () => {
    if (!profile) return
    if (!window.confirm(t('quickCommands.deleteProfileConfirm', { name: profile.name }))) return
    deleteProfile(profile.id)
    setQuickCommandProfile(tab.id, null)
  }

  const resetForm = () => {
    setAdding(false)
    setEditingId(null)
    setFormLabel('')
    setFormText('')
    setFormHex(false)
    setFormJson(false)
    setFormLineEnding('')
    setFormParameterValues({})
  }

  const startEdit = (cmd: QuickCommand) => {
    setAdding(false)
    setEditingId(cmd.id)
    setFormLabel(cmd.label)
    setFormHex(cmd.isHex)
    setFormLineEnding(cmd.lineEnding ?? '')
    const values = cmd.parameterValues ?? {}
    for (const key of findQuickCommandPlaceholders(cmd.text)) values[key] ??= ''
    setFormParameterValues(values)
    const asJson = !cmd.isHex && Boolean(cmd.isJson ?? looksLikeJson(cmd.text))
    setFormJson(asJson)
    setFormText(asJson ? prettyJson(cmd.text) : cmd.text)
  }

  const submitForm = () => {
    if (!profile || formText.trim().length === 0 || formHexInvalid || (formJson && formJsonInvalid))
      return
    const text = formJson ? minifyJson(formText) : formText
    const lineEnding = formLineEnding || undefined
    if (editingId) {
      persistCommands(
        profile.commands.map((c) =>
          c.id === editingId
            ? {
                ...c,
                label: formLabel.trim(),
                text,
                isHex: formHex,
                lineEnding,
                isJson: formJson,
                parameterValues: formParameterValues,
              }
            : c,
        ),
      )
    } else {
      const cmd: QuickCommand = {
        id: newCommandId(),
        label: formLabel.trim(),
        text,
        isHex: formHex,
        lineEnding,
        isJson: formJson,
        parameterValues: formParameterValues,
      }
      persistCommands([...profile.commands, cmd])
    }
    resetForm()
  }

  const removeCommand = (id: string) => {
    if (!profile) return
    persistCommands(profile.commands.filter((c) => c.id !== id))
    if (editingId === id) resetForm()
  }

  return (
    <>
      <div className="quick-commands-bar">
        <div className="quick-command-toolbar">
          <select
            className="quick-command-profile-select"
            value={profile?.id ?? ''}
            onChange={(e) => setQuickCommandProfile(tab.id, e.target.value || null)}
          >
            <option value="">{t('quickCommands.selectPlaceholder')}</option>
            {profiles.map((p) => (
              <option key={p.id} value={p.id}>
                {p.name}
              </option>
            ))}
          </select>
          <button
            type="button"
            className="icon-button"
            aria-label={t('quickCommands.newProfile')}
            title={t('quickCommands.newProfile')}
            onClick={handleNewProfile}
          >
            <PlusIcon />
          </button>
          {profile && (
            <button
              type="button"
              className="icon-button"
              aria-label={t('quickCommands.deleteProfile')}
              title={t('quickCommands.deleteProfileTitle', { name: profile.name })}
              onClick={handleDeleteProfile}
            >
              <TrashIcon />
            </button>
          )}
          {profile && (
            <button
              type="button"
              className={`icon-button ${wrapped ? 'on' : ''}`}
              aria-label={t('quickCommands.wrapRowsTitle')}
              aria-pressed={wrapped}
              title={t('quickCommands.wrapRowsTitle')}
              onClick={() => setWrapped((w) => !w)}
            >
              <RowsIcon />
            </button>
          )}
        </div>
        {profile && (
          <div className={`quick-command-chips ${wrapped ? 'wrapped' : ''}`}>
            {profile.commands.map((cmd) => (
              <QuickCommandChip
                key={cmd.id}
                cmd={cmd}
                disabled={tab.status !== 'open'}
                draggingCommandId={draggingCommandId}
                dropTargetCommandId={dropTargetCommandId}
                onCommandDragStart={(commandId) => {
                  setDraggingCommandId(commandId)
                  setDropTargetCommandId(null)
                }}
                onCommandDragOver={setDropTargetCommandId}
                onCommandDrop={reorderCommand}
                onCommandDragEnd={() => {
                  setDraggingCommandId(null)
                  setDropTargetCommandId(null)
                }}
                onRun={(values) => {
                  quickCommandDraftValues.set(cmd.id, values)
                  runCommand(cmd, values)
                }}
                onEdit={() => startEdit(cmd)}
                onRemove={() => removeCommand(cmd.id)}
                wrapped={wrapped}
                t={t}
              />
            ))}
            <button
              type="button"
              className="quick-command-chip quick-command-add"
              onClick={() => {
                resetForm()
                setAdding(true)
              }}
            >
              <PlusIcon /> {t('common.add')}
            </button>
          </div>
        )}
      </div>
      {(adding || editingId) && profile && (
        <div className="quick-command-form">
          <div className="quick-command-form-controls">
            <input
              type="text"
              placeholder={t('quickCommands.labelOptional')}
              value={formLabel}
              onChange={(e) => setFormLabel(e.target.value)}
            />
            {!formJson && (
              <input
                type="text"
                className={formHexInvalid ? 'invalid' : ''}
                placeholder={formHex ? t('send.hexPlaceholder') : t('quickCommands.commandText')}
                value={formText}
                onChange={(e) => setFormText(e.target.value)}
              />
            )}
            <label className="checkbox-field">
              <input
                type="checkbox"
                checked={formHex}
                onChange={(e) => {
                  const checked = e.target.checked
                  setFormHex(checked)
                  if (checked) setFormJson(false)
                }}
              />
              {t('send.hex')}
            </label>
            {!formHex && (
              <label className="checkbox-field">
                <input
                  type="checkbox"
                  checked={formJson}
                  onChange={(e) => {
                    const checked = e.target.checked
                    setFormJson(checked)
                    if (checked) setFormText((prev) => prettyJson(prev))
                  }}
                />
                {t('quickCommands.jsonMode')}
              </label>
            )}
            {formJson && (
              <button type="button" onClick={() => setFormText((prev) => prettyJson(prev))}>
                {t('quickCommands.formatJson')}
              </button>
            )}
            <select
              title={t('quickCommands.lineEndingTitle')}
              value={formLineEnding}
              onChange={(e) => setFormLineEnding(e.target.value as LineEnding | '')}
            >
              <option value="">{t('quickCommands.lineEndingInherit')}</option>
              <option value="none">{t('common.none')}</option>
              <option value="cr">CR</option>
              <option value="lf">LF</option>
              <option value="crlf">CRLF</option>
            </select>
            <button
              type="button"
              onClick={submitForm}
              disabled={formText.trim().length === 0 || formHexInvalid || formJsonInvalid}
            >
              {editingId ? t('common.save') : t('common.add')}
            </button>
            <button type="button" onClick={resetForm}>
              {t('common.cancel')}
            </button>
          </div>
          {formJson && (
            <textarea
              className={`quick-command-json-textarea ${formJsonInvalid ? 'invalid' : ''}`}
              placeholder={t('quickCommands.jsonPlaceholder')}
              value={formText}
              onChange={(e) => setFormText(e.target.value)}
              onKeyDown={(e) => handleJsonTextareaKeyDown(e, setFormText)}
              rows={5}
              autoFocus
            />
          )}
          <div className="quick-command-parameters">
            <strong>{t('quickCommands.parameters')}</strong>
            <span className="ota-hint">{t('quickCommands.parameterSyntax')}</span>
            <div className="quick-command-parameter-keys">
              {formParameterKeys.length > 0
                ? formParameterKeys.map((key) => (
                    <label className="quick-command-inline-parameter" key={key}>
                      <span>{key}</span>
                      <input
                        type="text"
                        aria-label={key}
                        value={formParameterValuesWithDefaults[key]}
                        onChange={(e) =>
                          setFormParameterValues((current) => ({
                            ...current,
                            [key]: e.target.value,
                          }))
                        }
                      />
                    </label>
                  ))
                : t('quickCommands.noParameters')}
            </div>
          </div>
          {formJsonInvalid && (
            <span className="quick-command-json-error">{t('quickCommands.invalidJson')}</span>
          )}
        </div>
      )}
    </>
  )
}
