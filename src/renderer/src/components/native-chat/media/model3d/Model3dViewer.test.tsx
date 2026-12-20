// @vitest-environment happy-dom
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { TooltipProvider } from '@/components/ui/tooltip'
import { Model3dViewer } from './Model3dViewer'

function makeBinaryStl(width = 100): Uint8Array {
  const buffer = new ArrayBuffer(84 + 50)
  const view = new DataView(buffer)
  view.setUint32(80, 1, true)
  view.setFloat32(96, width, true)
  view.setFloat32(112, 40, true)
  view.setFloat32(128, 25, true)
  return new Uint8Array(buffer)
}

afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
})

describe('Model3dViewer', () => {
  it('renders without WebGL, shows dimensions and A1 bed fit, and toggles controls', () => {
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(null)
    render(
      <TooltipProvider>
        <Model3dViewer bytes={makeBinaryStl(100)} filePath="/repo/bracket.stl" />
      </TooltipProvider>
    )

    expect(screen.getByText('100.0 × 40.0 × 25.0 mm')).toBeTruthy()
    expect(screen.getByText('1 triangles')).toBeTruthy()
    expect(screen.getByText('Fits A1 bed')).toBeTruthy()

    const wireframe = screen.getByRole('button', { name: 'Wireframe' })
    const grid = screen.getByRole('button', { name: 'Grid and axes' })
    expect(wireframe.getAttribute('aria-pressed')).toBe('false')
    expect(grid.getAttribute('aria-pressed')).toBe('true')

    fireEvent.click(wireframe)
    fireEvent.click(grid)
    expect(wireframe.getAttribute('aria-pressed')).toBe('true')
    expect(grid.getAttribute('aria-pressed')).toBe('false')

    fireEvent.click(screen.getByRole('button', { name: 'Reset view' }))
  })

  it('shows an oversize warning for prints larger than 256mm and an alert for malformed bytes', () => {
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(null)
    const { rerender } = render(
      <TooltipProvider>
        <Model3dViewer bytes={makeBinaryStl(300)} filePath="/repo/wing.stl" />
      </TooltipProvider>
    )
    expect(screen.getByText('Exceeds 256 mm A1 bed')).toBeTruthy()

    rerender(
      <TooltipProvider>
        <Model3dViewer bytes={new Uint8Array([1, 2, 3])} filePath="/repo/corrupt.stl" />
      </TooltipProvider>
    )
    expect(screen.getByRole('alert')).toBeTruthy()
  })
})
