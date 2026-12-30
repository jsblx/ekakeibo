import { createContext } from 'react'

/**
 * True in a page that is drawn ahead for the swipe between the tabs: see TabPreviews. It stands still
 * at its top, whatever the page on the screen is scrolled to.
 */
export const PreviewContext = createContext(false)
