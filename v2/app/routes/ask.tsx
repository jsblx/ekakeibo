import { useState } from 'react'
import controls from '../components/Controls.module.css'
import { PageHeader } from '../components/Page.tsx'
import { readKey, removeKey, saveKey, useAsk } from '../data/ask.ts'
import styles from './ask.module.css'

/** A proof of concept: one question about the books and one answer from Claude, with the person's own key. */
export default function Ask() {
  const [key, setKey] = useState(readKey)
  const [question, setQuestion] = useState('')
  const ask = useAsk()

  const changeKey = (next: string) => {
    setKey(next)
    if (next.trim()) saveKey(next.trim())
    else removeKey()
  }

  return (
    <>
      <PageHeader title="Ask" back={{ to: '/more', label: 'Back to More' }} short="A question" />
      <form
        className={styles.form}
        onSubmit={(event) => {
          event.preventDefault()
          ask.mutate({ question: question.trim(), key: key.trim() })
        }}
      >
        <label className={controls.field}>
          Anthropic API key
          <span className={styles.key}>
            <input
              className={controls.input}
              type="password"
              autoComplete="off"
              spellCheck={false}
              placeholder="sk-ant-…"
              value={key}
              onChange={(event) => changeKey(event.target.value)}
            />
            {key && (
              <button type="button" className={controls.quietButton} onClick={() => changeKey('')}>
                Remove
              </button>
            )}
          </span>
        </label>
        <p className={styles.text}>
          The key stays on this device. Sent to Anthropic with your question: your accounts with their balances, your
          categories and budgets, the cash flow of this month and the three before it, and the latest transactions
          with their descriptions and notes. That includes the accounts other people share with you.
        </p>
        <label className={controls.field}>
          Question
          <textarea
            className={`${controls.input} ${styles.question}`}
            rows={3}
            placeholder="What did I spend most on last month?"
            value={question}
            onChange={(event) => setQuestion(event.target.value)}
          />
        </label>
        <button type="submit" className={controls.button} disabled={ask.isPending || !key.trim() || !question.trim()}>
          {ask.isPending ? 'Asking…' : 'Send'}
        </button>
      </form>
      {ask.isPending && (
        <p className={styles.text} role="status">
          Waiting for the answer…
        </p>
      )}
      {ask.error && (
        <p className={`${styles.text} ${controls.error}`} role="alert">
          {ask.error.message}
        </p>
      )}
      {ask.data && !ask.isPending && <p className={styles.answer}>{ask.data}</p>}
    </>
  )
}
