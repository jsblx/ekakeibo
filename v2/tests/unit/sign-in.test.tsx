// @vitest-environment jsdom
import { cleanup, render, screen } from '@testing-library/react'
import { afterEach, expect, test } from 'vitest'
import { SignIn } from '../../app/components/SignIn.tsx'

afterEach(cleanup)

const GOOGLE = { id: 'google', label: 'Google', url: '/api/sign-in/google' }
const OTHER = { id: 'example', label: 'Example', url: '/api/sign-in/example' }

test('one method is the single "Sign in" button, without a name', () => {
  render(<SignIn methods={[GOOGLE]} />)
  const links = screen.getAllByRole('link')
  expect(links).toHaveLength(1)
  expect(links[0]!.textContent).toBe('Sign in')
  expect(links[0]!.getAttribute('href')).toBe(GOOGLE.url)
})

test('two methods are one button each, named', () => {
  render(<SignIn methods={[GOOGLE, OTHER]} />)
  expect(screen.getAllByRole('link')).toHaveLength(2)
  expect(screen.getByRole('link', { name: 'Sign in with Google' }).getAttribute('href')).toBe(GOOGLE.url)
  expect(screen.getByRole('link', { name: 'Sign in with Example' }).getAttribute('href')).toBe(OTHER.url)
  expect(screen.queryByText('Signing in is not set up on this server yet.')).toBeNull()
})

test('no method says that signing in is not set up', () => {
  render(<SignIn methods={[]} />)
  expect(screen.queryByRole('link')).toBeNull()
  expect(screen.getByText('Signing in is not set up on this server yet.')).toBeTruthy()
})
