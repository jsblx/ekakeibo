import { Link } from 'react-router'
import { useRuleSuggestions } from '../data/imports.ts'
import controls from './Controls.module.css'
import form from './NoteDialogs.module.css'
import notice from './Notice.module.css'

/** Says that there are rules to look at. Nothing is changed without being asked for. */
export function Suggested() {
  const rules = useRuleSuggestions().data?.length ?? 0
  return (
    <>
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
