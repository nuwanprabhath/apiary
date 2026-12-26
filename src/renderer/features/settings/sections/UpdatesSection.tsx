import type { JSX } from 'react'
import type { UpdateStatusPayload } from '@shared/api'
import { formatVersion, formatChecked } from '../../update'
import { SettingGroup, SettingRow } from '../../../ui/SettingRows'
import { CheckboxSetting } from '../fields/CheckboxSetting'
import { NumberSetting } from '../fields/NumberSetting'
import { type DraftEdit, draftNumber, draftSwitch } from '../controls/draftFields'
import { CheckNowButton, useUpdateCheck } from '../controls/updateCheck'

/** Check-interval presets, in hours. */
const UPDATE_INTERVAL_PRESETS = [1, 6, 12, 24]

/**
 * `update` comes from App, which already holds the one shared `useUpdate()` subscription the
 * banner reads, so the two never disagree.
 */
export function UpdatesSection(
  { draft, patch, update }: DraftEdit & { update: UpdateStatusPayload | null },
): JSX.Element {
  const { checking, result, check } = useUpdateCheck()

  return (
    <>
      <SettingGroup>
        <SettingRow
          testId="update-version-row"
          label={`Version ${update === null ? '—' : formatVersion(update.currentVersion)}`}
          help={(
            <>
              Last checked: {formatChecked(update?.lastCheckedAt ?? null)}
              {update !== null && update.capability.kind !== 'auto' && <><br />{update.capability.reason}</>}
              {update?.skippedVersion !== null && update?.skippedVersion !== undefined && (
                <><br />Skipping {formatVersion(update.skippedVersion)}. A newer release than that is still offered.</>
              )}
              {result !== null && <><br /><span data-testid="update-check-result">{result}</span></>}
            </>
          )}
          control={<CheckNowButton update={update} checking={checking} check={check} />}
        />
      </SettingGroup>

      <SettingGroup title="New versions">
        <CheckboxSetting
          {...draftSwitch('updateAutomaticChecks', { draft, patch })}
          label="Check for updates automatically"
          help="Apiary asks GitHub for a newer release and tells you if there is one. Nothing is downloaded or installed without you saying so."
          dependent={draft.updateAutomaticChecks && (
            <NumberSetting
              {...draftNumber('updateCheckIntervalHours', { draft, patch })}
              label="Every"
              presets={UPDATE_INTERVAL_PRESETS.map((hrs) => ({
                value: hrs, testId: `setting-update-preset-${String(hrs)}`, label: `${String(hrs)}h`,
              }))}
            />
          )}
        />
        <CheckboxSetting
          {...draftSwitch('updateAutoDownload', { draft, patch })}
          label="Download updates as soon as they are found"
          help={update?.capability.kind === 'assisted'
            ? 'The installer is fetched in the background and opened when it is ready, without waiting for you to press Download.'
            : 'The update is fetched in the background, so installing it is just a restart. Nothing restarts on its own.'}
        />
        <CheckboxSetting
          {...draftSwitch('updateAllowPrerelease', { draft, patch })}
          label="Include pre-release versions"
          help="Offers beta builds as well as finished releases, to test what is coming next."
        />
      </SettingGroup>

      <ResumeAfterUpdateSwitches draft={draft} patch={patch} />
    </>
  )
}

/** The two switches for sessions carrying on after an update. Neither disables the other. */
function ResumeAfterUpdateSwitches({ draft, patch }: DraftEdit): JSX.Element {
  return (
    <SettingGroup title="Interrupted sessions">
      <CheckboxSetting
        {...draftSwitch('updateResumeInterrupted', { draft, patch })}
        label="Carry on interrupted sessions after an update"
        help="Sessions that were working, running background tasks, holding scheduled jobs or waiting on you are resumed and told what stopped. Idle ones are left alone."
      />

      <CheckboxSetting
        {...draftSwitch('updateResumeAfterCrash', { draft, patch })}
        label="Carry on interrupted sessions after Apiary stops unexpectedly"
        help="Off by default: if a session's own work made Apiary stop, resuming it could stop Apiary again."
      />
    </SettingGroup>
  )
}
