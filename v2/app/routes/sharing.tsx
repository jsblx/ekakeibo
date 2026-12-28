import { useState, type ReactNode } from 'react'
import { AccountDialog } from '../components/BookDialogs.tsx'
import controls from '../components/Controls.module.css'
import { DataList, toEntries, type Column, type RowDetails } from '../components/DataList.tsx'
import { Amount } from '../components/Money.tsx'
import { LoadState, PageHeader } from '../components/Page.tsx'
import { ConfirmDialog, ShareDialog, TextDialog } from '../components/SharingDialogs.tsx'
import type { AccountDetails, Group, GroupMember } from '../data/sharing-types.ts'
import { useAccountDetails, useChange, useGroups, useInvitations, usePerson, useSignOut } from '../data/sharing.ts'
import styles from './sharing.module.css'

type Open =
  | { dialog: 'add-account' | 'add-group' | 'rename-me' }
  | { dialog: 'share' | 'edit-account' | 'delete-account'; account: AccountDetails }
  | { dialog: 'invite' | 'rename-group' | 'delete-group' | 'leave-group'; group: Group }
  | { dialog: 'remove-member'; group: Group; member: GroupMember }

function Section({ title, action, children }: { title: string; action?: ReactNode; children: ReactNode }) {
  return (
    <section className={styles.section} aria-label={title}>
      <div className={styles.heading}>
        <h2>{title}</h2>
        {action}
      </div>
      {children}
    </section>
  )
}

const RIGHTS = 'set categories, add notes'

/** The accounts the person sees, each with who sees it. Only those of one's own offer actions. */
function Accounts({ accounts, groups, onOpen }: { accounts: AccountDetails[]; groups: Group[]; onOpen: (open: Open) => void }) {
  const people = new Map(groups.flatMap((group) => group.members).map((member) => [member.id, member]))
  // One person can be shared with through more than one group.
  const sharedWith = (account: AccountDetails) => [...new Set(account.shares.map((share) => share.personId))]
  const withEmail = (id: string, name = '…') => {
    const person = people.get(id)
    return person ? `${person.name} (${person.email})` : name
  }
  const whoSees = (account: AccountDetails) => {
    if (!account.isMine) return `Belongs to ${account.ownerName}`
    const names = sharedWith(account).map((id) => people.get(id)?.name ?? '…')
    if (!names.length) return 'Only you'
    return `${['You', ...names.slice(0, -1)].join(', ')} and ${names.at(-1)}`
  }
  const balance = (account: AccountDetails) => (
    <Amount smallCode money={{ amount: account.balance, currency: account.currency }} />
  )

  const columns: Column<AccountDetails>[] = [
    { header: 'Account', width: 'minmax(0, 1fr)', phone: 'title', cell: (account) => account.name },
    { header: 'Who sees it', width: 'minmax(0, 1fr)', phone: 'detail', cell: whoSees },
    { header: 'Balance', width: '170px', phone: 'value', end: true, cell: balance },
    {
      header: 'Actions',
      hideHeader: true,
      width: '270px',
      phone: 'action',
      end: true,
      cell: (account) =>
        account.isMine && (
          <div className={styles.actions}>
            <Quiet label={of('Share', account.name)} onClick={() => onOpen({ dialog: 'share', account })} />
            <Quiet label={of('Edit', account.name)} onClick={() => onOpen({ dialog: 'edit-account', account })} />
            <Quiet label={of('Delete', account.name)} onClick={() => onOpen({ dialog: 'delete-account', account })} />
          </div>
        ),
    },
  ]

  const rowOf = (account: AccountDetails): RowDetails => ({
    name: account.name,
    about: balance(account),
    facts: account.isMine
      ? [
          ['Owner', 'you'],
          // The email address tells apart two people with the same name.
          ...(account.shares.length
            ? sharedWith(account).map((id): [string, string] => [`${withEmail(id)} can`, RIGHTS])
            : ([['Shared with', 'nobody']] satisfies [string, string][])),
        ]
      : [
          ['Owner', withEmail(account.ownerId, account.ownerName)],
          ['You can', RIGHTS],
        ],
    actions: account.isMine
      ? [
          { label: 'Share', onSelect: () => onOpen({ dialog: 'share', account }) },
          { label: 'Edit', onSelect: () => onOpen({ dialog: 'edit-account', account }) },
          { label: 'Delete…', danger: true, onSelect: () => onOpen({ dialog: 'delete-account', account }) },
        ]
      : [],
  })

  return (
    <section className={styles.accounts} aria-label="Accounts">
      <h2 className={styles.band}>Accounts</h2>
      <DataList
        label="Accounts"
        columns={columns}
        entries={toEntries(accounts)}
        rowOf={rowOf}
        emptyText="No accounts yet."
      />
    </section>
  )
}

function Quiet({ label, onClick, disabled }: { label: ReactNode; onClick: () => void; disabled?: boolean }) {
  return (
    <button type="button" className={controls.quietButton} onClick={onClick} disabled={disabled}>
      {label}
    </button>
  )
}

/** Says for screen readers which record a button belongs to. */
const of = (label: string, name: string) => (
  <>
    {label}
    <span className={styles.hidden}> {name}</span>
  </>
)

export default function Sharing() {
  const { person, refresh } = usePerson()
  const accounts = useAccountDetails()
  const groups = useGroups()
  const invitations = useInvitations()
  const change = useChange()
  const signOut = useSignOut()
  const [open, setOpen] = useState<Open | null>(null)
  const close = () => setOpen(null)

  const reads = [accounts, groups, invitations]
  const back = { to: '/more', label: 'Back to More' }
  const count = accounts.data?.length
  const short = count === undefined ? undefined : `${count} ${count === 1 ? 'account' : 'accounts'}`
  if (!person || !accounts.data || !groups.data || !invitations.data) {
    return (
      <>
        <PageHeader title="Accounts and sharing" back={back} />
        <LoadState
          failed={!person || reads.some((read) => read.isError)}
          onRetry={() => void Promise.all([refresh(), ...reads.map((read) => read.refetch())])}
        />
      </>
    )
  }

  const problem = change.error ?? signOut.error

  return (
    <>
      <PageHeader
        title="Accounts and sharing"
        back={back}
        short={short}
        add={{ label: 'Add account', onClick: () => setOpen({ dialog: 'add-account' }) }}
      />
      {problem && (
        <p className={`${controls.error} ${styles.problem}`} role="alert">
          {problem.message}
        </p>
      )}

      {invitations.data.length > 0 && (
        <Section title="Invitations for you">
          <ul className={styles.list}>
            {invitations.data.map((invitation) => (
              <li key={invitation.id} className={styles.row}>
                <p className={styles.main}>
                  <strong>{invitation.groupName}</strong>
                  <span className={styles.detail}>From {invitation.invitedBy}</span>
                </p>
                <button
                  type="button"
                  className={controls.button}
                  disabled={change.isPending}
                  onClick={() => change.mutate({ method: 'POST', path: `invitations/${invitation.id}/accept` })}
                >
                  {of('Accept', invitation.groupName)}
                </button>
                <Quiet
                  label={of('Decline', invitation.groupName)}
                  disabled={change.isPending}
                  onClick={() => change.mutate({ method: 'DELETE', path: `invitations/${invitation.id}` })}
                />
              </li>
            ))}
          </ul>
        </Section>
      )}

      <Accounts accounts={accounts.data} groups={groups.data} onOpen={setOpen} />

      <Section
        title="Groups"
        action={
          <button type="button" className={controls.button} onClick={() => setOpen({ dialog: 'add-group' })}>
            Add group
          </button>
        }
      >
        {groups.data.length === 0 && (
          <p className={styles.empty}>No groups yet. Add one, for example for your household, to share accounts.</p>
        )}
        {groups.data.map((group) => (
          <div key={group.id} className={styles.group} role="group" aria-label={group.name}>
            <div className={styles.row}>
              <h3 className={styles.main}>{group.name}</h3>
              {group.isManager ? (
                <>
                  <Quiet label={of('Invite', `to ${group.name}`)} onClick={() => setOpen({ dialog: 'invite', group })} />
                  <Quiet label={of('Rename', group.name)} onClick={() => setOpen({ dialog: 'rename-group', group })} />
                  <Quiet label={of('Delete', group.name)} onClick={() => setOpen({ dialog: 'delete-group', group })} />
                </>
              ) : (
                <Quiet label={of('Leave', group.name)} onClick={() => setOpen({ dialog: 'leave-group', group })} />
              )}
            </div>
            <ul className={styles.list}>
              {group.members.map((member) => (
                <li key={member.id} className={styles.row}>
                  <p className={styles.main}>
                    {member.name}
                    {member.id === person.id && ' (you)'}
                    <span className={styles.detail}>
                      {member.email}
                      {member.isManager && ' · manages the group'}
                    </span>
                  </p>
                  {group.isManager && !member.isManager && (
                    <Quiet
                      label={of('Remove', member.name)}
                      onClick={() => setOpen({ dialog: 'remove-member', group, member })}
                    />
                  )}
                </li>
              ))}
              {group.invitations.map((invitation) => (
                <li key={invitation.id} className={styles.row}>
                  <p className={styles.main}>
                    {invitation.email}
                    <span className={styles.detail}>Invited, not accepted yet</span>
                  </p>
                  <Quiet
                    label={of('Take back', invitation.email)}
                    disabled={change.isPending}
                    onClick={() => change.mutate({ method: 'DELETE', path: `invitations/${invitation.id}` })}
                  />
                </li>
              ))}
            </ul>
          </div>
        ))}
      </Section>

      <Section title="You">
        <div className={styles.row}>
          <p className={styles.main}>
            <strong>{person.name}</strong>
            <span className={styles.detail}>{person.email}</span>
          </p>
          <Quiet label={of('Rename', 'yourself')} onClick={() => setOpen({ dialog: 'rename-me' })} />
          <Quiet label="Sign out" disabled={signOut.isPending} onClick={() => signOut.mutate('sign-out')} />
          <Quiet
            label="Sign out on all devices"
            disabled={signOut.isPending}
            onClick={() => signOut.mutate('sign-out-everywhere')}
          />
        </div>
      </Section>

      {open && <OpenDialog open={open} accounts={accounts.data} groups={groups.data} onClose={close} />}
    </>
  )
}

function OpenDialog({
  open,
  accounts,
  groups,
  onClose,
}: {
  open: Open
  accounts: AccountDetails[]
  groups: Group[]
  onClose: () => void
}) {
  const { person, refresh } = usePerson()
  switch (open.dialog) {
    case 'add-account':
      return <AccountDialog onClose={onClose} />
    case 'add-group':
      return (
        <TextDialog
          title="Add group"
          label="Name"
          action="Add group"
          change={(name) => ({ method: 'POST', path: 'groups', body: { name } })}
          onClose={onClose}
        />
      )
    case 'rename-me':
      return (
        <TextDialog
          title="Your name"
          label="Name, as others in your groups see it"
          action="Save"
          initial={person?.name}
          change={(name) => ({ method: 'PATCH', path: 'me', body: { name } })}
          onSaved={refresh}
          onClose={onClose}
        />
      )
    case 'share': {
      // The newest version, because each tick changes it while the dialog is open.
      const account = accounts.find((known) => known.id === open.account.id) ?? { ...open.account, shares: [] }
      return <ShareDialog account={account} groups={groups} onClose={onClose} />
    }
    case 'edit-account':
      return <AccountDialog account={open.account} onClose={onClose} />
    case 'delete-account':
      return (
        <ConfirmDialog
          title="Delete account?"
          text={`${open.account.name} is deleted with all its transactions and notes, for you and for everybody it is shared with. This cannot be undone.`}
          action="Delete"
          change={{ method: 'DELETE', path: `accounts/${open.account.id}` }}
          onClose={onClose}
        />
      )
    case 'invite':
      return (
        <TextDialog
          title={`Invite to ${open.group.name}`}
          label="Email address"
          type="email"
          action="Invite"
          change={(email) => ({ method: 'POST', path: `groups/${open.group.id}/invitations`, body: { email } })}
          onClose={onClose}
        >
          <p>
            The invitation waits for them in the app for 7 days; no email is sent. They can only sign in if their address
            is on the list of this server.
          </p>
        </TextDialog>
      )
    case 'rename-group':
      return (
        <TextDialog
          title="Rename group"
          label="Name"
          action="Save"
          initial={open.group.name}
          change={(name) => ({ method: 'PATCH', path: `groups/${open.group.id}`, body: { name } })}
          onClose={onClose}
        />
      )
    case 'delete-group':
      return (
        <ConfirmDialog
          title="Delete group?"
          text={`Everything shared through ${open.group.name} is no longer shared. The accounts stay with their owners.`}
          action="Delete"
          change={{ method: 'DELETE', path: `groups/${open.group.id}` }}
          onClose={onClose}
        />
      )
    case 'leave-group':
      return (
        <ConfirmDialog
          title="Leave group?"
          text={`You no longer see what is shared with you through ${open.group.name}, and the others no longer see what you shared.`}
          action="Leave"
          change={{ method: 'DELETE', path: `groups/${open.group.id}/members/${person?.id}` }}
          onClose={onClose}
        />
      )
    case 'remove-member':
      return (
        <ConfirmDialog
          title="Remove from group?"
          text={`${open.member.name} no longer sees what is shared through ${open.group.name}, and the others no longer see what they shared.`}
          action="Remove"
          change={{ method: 'DELETE', path: `groups/${open.group.id}/members/${open.member.id}` }}
          onClose={onClose}
        />
      )
  }
}
