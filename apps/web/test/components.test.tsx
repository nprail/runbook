import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, it, vi } from 'vitest'
import { Tabs, ToastProvider, Chip } from '../src/components/ui'

describe('ui components', () => {
  it('Tabs marks the selected tab and reports changes', async () => {
    const onChange = vi.fn()
    render(
      <Tabs
        label="Phase"
        value="setup"
        onChange={onChange}
        options={[
          { value: 'setup', label: 'Setup' },
          { value: 'service', label: 'Service', count: 3 },
        ]}
      />,
    )
    expect(screen.getByRole('tab', { name: 'Setup' })).toHaveAttribute(
      'aria-selected',
      'true',
    )
    await userEvent.click(screen.getByRole('tab', { name: /Service/ }))
    expect(onChange).toHaveBeenCalledWith('service')
  })

  it('Chip renders its text', () => {
    render(
      <ToastProvider>
        <Chip tone="ok">Done</Chip>
      </ToastProvider>,
    )
    expect(screen.getByText('Done')).toBeInTheDocument()
  })
})
