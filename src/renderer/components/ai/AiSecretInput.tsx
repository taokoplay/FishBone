import { useState } from 'react'
import { aiChannelsT as t } from '../../messages/aiChannels'
import type { CredentialAction } from './ai-utils'

export function AiSecretInput({ id, label, configured, action, value, hint, disabled, placeholder, onChange, onClear, onRestore }: {
  id: string
  label: string
  configured: boolean
  action: CredentialAction
  value: string
  hint: string
  disabled?: boolean
  placeholder?: string
  onChange: (value: string) => void
  onClear: () => void
  onRestore: () => void
}) {
  const [visible, setVisible] = useState(false)
  const clearPending = action === 'clear'
  const inputPlaceholder = clearPending
    ? ''
    : (value === '' && configured && action === 'preserve')
      ? t('apiKeyKeep')
      : (placeholder ?? t('apiKeyPlaceholder'))

  return (
    <div className="ai-field">
      <label className="ai-field-label" htmlFor={id}>{label}</label>
      <div className="ai-secret-row">
        <input
          id={id}
          className="ai-input"
          type={visible ? 'text' : 'password'}
          value={value}
          autoComplete="off"
          spellCheck={false}
          disabled={disabled || clearPending}
          placeholder={inputPlaceholder}
          onChange={(event) => onChange(event.target.value)}
        />
        {value !== '' && !clearPending ? (
          <button
            type="button"
            className="set-btn ai-secret-toggle"
            disabled={disabled}
            aria-label={visible ? t('hide') : t('show')}
            onClick={() => setVisible((current) => !current)}
          >{visible ? t('hide') : t('show')}</button>
        ) : null}
      </div>
      <div className="ai-hint-row">
        <span className="hint">{clearPending ? t('clearPending') : hint}</span>
        {configured && !clearPending ? (
          <button type="button" className="ai-link-btn" disabled={disabled} onClick={onClear}>{t('clearCredential')}</button>
        ) : null}
        {clearPending ? (
          <button type="button" className="ai-link-btn" disabled={disabled} onClick={onRestore}>{t('keepCredential')}</button>
        ) : null}
      </div>
    </div>
  )
}
