import { type JSX, useEffect, useState } from 'react'
import { spellingLanguages } from '../../../state/spelling'
import type { DraftEdit } from './draftFields'

export function ProofingLanguageSelect({ draft, patch, name }: DraftEdit & { name?: string }): JSX.Element {
  const [languages, setLanguages] = useState<string[]>([])
  useEffect(() => { void spellingLanguages().then(setLanguages) }, [])
  // A saved language this machine no longer has stays listed, so the select shows what is saved.
  const saved = draft.proofingLanguage
  const options = saved === 'system' || languages.includes(saved) ? languages : [...languages, saved]
  return (
    <select
      className="theme-model"
      data-testid="proofing-language-select"
      aria-label={name}
      value={saved}
      onChange={(e) => { patch({ proofingLanguage: e.target.value }) }}
    >
      <option value="system">Follow the system language</option>
      {options.map((code) => <option key={code} value={code}>{code}</option>)}
    </select>
  )
}
