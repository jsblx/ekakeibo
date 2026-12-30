import { useContext } from 'react'
import styles from './EmptyPage.module.css'
import { PreviewContext } from './preview.ts'

export function EmptyPage({ title, text }: { title: string; text: string }) {
  const preview = useContext(PreviewContext)
  return (
    <>
      {!preview && <title>{`${title} · eKakeibo`}</title>}
      <h1 className={styles.title}>{title}</h1>
      <p className={styles.card}>{text}</p>
    </>
  )
}
