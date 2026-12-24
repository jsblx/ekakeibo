import styles from './EmptyPage.module.css'

export function EmptyPage({ title, text }: { title: string; text: string }) {
  return (
    <>
      <title>{`${title} · eKakeibo`}</title>
      <h1 className={styles.title}>{title}</h1>
      <p className={styles.card}>{text}</p>
    </>
  )
}
