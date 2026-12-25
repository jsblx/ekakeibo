import { Link } from 'react-router'
import { useRuleSuggestions } from '../data/imports.ts'
import { MOST_SUGGESTED_PAIRS } from '../data/transfer-types.ts'
import { useTransferSuggestions } from '../data/transfers.ts'
import controls from './Controls.module.css'
import form from './NoteDialogs.module.css'
import notice from './Notice.module.css'

/** Says that there is something to look at. Nothing is changed without being asked for. */
export function Suggested() {
  const transfers = useTransferSuggestions().data?.length ?? 0
  const rules = useRuleSuggestions().data?.length ?? 0
  return (
    <>
      {transfers > 0 && (
        <div className={notice.notice}>
          <p>
            {transfers === 1
              ? '1 pair of transactions looks'
              : `${transfers}${transfers === MOST_SUGGESTED_PAIRS ? ' or more' : ''} pairs of transactions look`}{' '}
            like a transfer.
          </p>
          <Link to="/transfers" className={`${controls.quietButton} ${form.link}`}>
            Look at {transfers === 1 ? 'it' : 'them'}
          </Link>
        </div>
      )}
      {rules > 0 && (
        <div className={notice.notice}>
          <p>{rules === 1 ? '1 category rule is' : `${rules} category rules are`} suggested from your corrections.</p>
          <Link to="/category-rules" className={`${controls.quietButton} ${form.link}`}>
            See {rules === 1 ? 'the rule' : 'the rules'}
          </Link>
        </div>
      )}
    </>
  )
}
