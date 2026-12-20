import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { Grid3x3, RotateCcw, Box } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip'
import { useIntlLocale, useTranslate } from '@/i18n/use-translate'
import {
  formatModel3dDimensions,
  type ParsedModel3d
} from '../../../../../../shared/file-preview/model3d/model3d-types'
import { parseModel3d } from '../../../../../../shared/file-preview/model3d/parse-model3d'
import {
  clampModel3dDistance,
  clampModel3dPitch,
  defaultModel3dCamera,
  type Model3dCamera
} from './model3d-camera'
import { renderModel3dCanvas2d } from './model3d-canvas2d-renderer'
import { createModel3dWebglRenderer, type Model3dWebglHandle } from './model3d-webgl-renderer'

function readIsDarkTheme(element: Element | null): boolean {
  const root = element?.closest('.dark, .light') ?? document.documentElement
  return root.classList.contains('dark')
}

export function Model3dViewer({
  bytes,
  filePath
}: {
  bytes: Uint8Array
  filePath: string
}): React.JSX.Element {
  const t = useTranslate()
  const parsed = useMemo<{ ok: true; model: ParsedModel3d } | { ok: false }>(() => {
    try {
      return { ok: true, model: parseModel3d(bytes, filePath) }
    } catch {
      return { ok: false }
    }
  }, [bytes, filePath])

  if (!parsed.ok) {
    return (
      <div
        role="alert"
        className="flex flex-1 items-center justify-center p-6 text-center text-sm text-muted-foreground"
      >
        {t('components.native-chat.model3d.parseFailed', "Couldn't parse this 3D model.")}
      </div>
    )
  }

  return <Model3dViewport model={parsed.model} />
}

export default Model3dViewer

function Model3dViewport({ model }: { model: ParsedModel3d }): React.JSX.Element {
  const t = useTranslate()
  const intlLocale = useIntlLocale()
  const containerRef = useRef<HTMLDivElement | null>(null)
  const canvasRef = useRef<HTMLCanvasElement | null>(null)
  const webglRef = useRef<Model3dWebglHandle | null>(null)
  const cameraRef = useRef<Model3dCamera>(defaultModel3dCamera(model.bounds))
  const dragRef = useRef<{
    pointerId: number
    x: number
    y: number
    pan: boolean
  } | null>(null)
  const [wireframe, setWireframe] = useState(false)
  const [showGrid, setShowGrid] = useState(true)
  const [renderTick, setRenderTick] = useState(0)

  const paint = useCallback(
    (currentWireframe: boolean, currentShowGrid: boolean, camera: Model3dCamera): void => {
      const canvas = canvasRef.current
      if (!canvas) {
        return
      }
      const isDark = readIsDarkTheme(canvas)
      if (webglRef.current) {
        webglRef.current.render(camera, {
          wireframe: currentWireframe,
          showGrid: currentShowGrid,
          isDark
        })
        return
      }
      renderModel3dCanvas2d(canvas, model, camera, {
        wireframe: currentWireframe,
        showGrid: currentShowGrid,
        isDark
      })
    },
    [model]
  )

  useEffect(() => {
    cameraRef.current = defaultModel3dCamera(model.bounds)
    const canvas = canvasRef.current
    if (!canvas) {
      return
    }
    let handle: Model3dWebglHandle | null = null
    try {
      handle = createModel3dWebglRenderer(canvas, model)
    } catch {
      handle = null
    }
    webglRef.current = handle
    return () => {
      handle?.dispose()
      webglRef.current = null
    }
  }, [model])

  useEffect(() => {
    const container = containerRef.current
    const canvas = canvasRef.current
    if (!container || !canvas) {
      return
    }
    const resize = (): void => {
      const rect = container.getBoundingClientRect()
      const dpr = Math.min(window.devicePixelRatio || 1, 2)
      const width = Math.max(Math.round(rect.width * dpr), 1)
      const height = Math.max(Math.round(rect.height * dpr), 1)
      if (canvas.width !== width || canvas.height !== height) {
        canvas.width = width
        canvas.height = height
      }
      setRenderTick((n) => n + 1)
    }
    resize()
    if (typeof ResizeObserver === 'undefined') {
      return
    }
    const observer = new ResizeObserver(resize)
    observer.observe(container)
    return () => observer.disconnect()
  }, [])

  useEffect(() => {
    paint(wireframe, showGrid, cameraRef.current)
  }, [model, paint, renderTick, showGrid, wireframe])

  const resetView = (): void => {
    cameraRef.current = defaultModel3dCamera(model.bounds)
    paint(wireframe, showGrid, cameraRef.current)
  }

  const updateCamera = (next: Model3dCamera): void => {
    cameraRef.current = next
    paint(wireframe, showGrid, next)
  }

  const dimensionsLabel = formatModel3dDimensions(model.dimensionsMm, model.unitsInMm)
  const triangleLabel = `${model.triangleCount.toLocaleString(intlLocale)} ${t(
    'components.native-chat.model3d.triangles',
    'triangles'
  )}`
  const wireframeLabel = t('components.native-chat.model3d.wireframe', 'Wireframe')
  const gridLabel = t('components.native-chat.model3d.gridAxes', 'Grid and axes')
  const resetLabel = t('components.native-chat.model3d.resetView', 'Reset view')

  return (
    <div
      ref={containerRef}
      className="relative flex min-h-0 flex-1 select-none overflow-hidden bg-editor-surface"
      onContextMenu={(event) => event.preventDefault()}
    >
      <canvas
        ref={canvasRef}
        tabIndex={0}
        aria-label={t('components.native-chat.model3d.canvasLabel', 'Interactive 3D model viewer')}
        className="block size-full cursor-grab active:cursor-grabbing focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
        onDoubleClick={resetView}
        onPointerDown={(event) => {
          const pan = event.shiftKey || event.button === 1 || event.button === 2
          dragRef.current = { pointerId: event.pointerId, x: event.clientX, y: event.clientY, pan }
          event.currentTarget.setPointerCapture?.(event.pointerId)
        }}
        onPointerMove={(event) => {
          const drag = dragRef.current
          if (!drag || drag.pointerId !== event.pointerId) {
            return
          }
          const dx = event.clientX - drag.x
          const dy = event.clientY - drag.y
          drag.x = event.clientX
          drag.y = event.clientY
          const current = cameraRef.current
          if (drag.pan) {
            const panScale = current.distance * 0.0018
            updateCamera({
              ...current,
              panX: current.panX + dx * panScale,
              panY: current.panY - dy * panScale
            })
            return
          }
          updateCamera({
            ...current,
            yaw: current.yaw + dx * 0.01,
            pitch: clampModel3dPitch(current.pitch + dy * 0.01)
          })
        }}
        onPointerUp={(event) => {
          if (dragRef.current?.pointerId === event.pointerId) {
            dragRef.current = null
            event.currentTarget.releasePointerCapture?.(event.pointerId)
          }
        }}
        onPointerCancel={() => {
          dragRef.current = null
        }}
        onWheel={(event) => {
          event.preventDefault()
          const current = cameraRef.current
          const factor = Math.exp(event.deltaY * 0.0015)
          updateCamera({
            ...current,
            distance: clampModel3dDistance(current.distance * factor, model.bounds.radius)
          })
        }}
        onKeyDown={(event) => {
          const current = cameraRef.current
          const key = event.key.toLowerCase()
          if (key === 'r') {
            resetView()
          } else if (key === 'w') {
            setWireframe((v) => !v)
          } else if (key === 'g') {
            setShowGrid((v) => !v)
          } else if (event.key === 'ArrowLeft') {
            updateCamera({ ...current, yaw: current.yaw - 0.12 })
          } else if (event.key === 'ArrowRight') {
            updateCamera({ ...current, yaw: current.yaw + 0.12 })
          } else if (event.key === 'ArrowUp') {
            updateCamera({ ...current, pitch: clampModel3dPitch(current.pitch - 0.1) })
          } else if (event.key === 'ArrowDown') {
            updateCamera({ ...current, pitch: clampModel3dPitch(current.pitch + 0.1) })
          } else if (event.key === '+' || event.key === '=') {
            updateCamera({
              ...current,
              distance: clampModel3dDistance(current.distance * 0.85, model.bounds.radius)
            })
          } else if (event.key === '-') {
            updateCamera({
              ...current,
              distance: clampModel3dDistance(current.distance * 1.18, model.bounds.radius)
            })
          }
        }}
      />
      <div className="pointer-events-auto absolute right-3 top-3 flex items-center gap-0.5 rounded-lg border border-border bg-popover/90 p-0.5 shadow-sm backdrop-blur-sm">
        <Tooltip>
          <TooltipTrigger asChild>
            <Button
              type="button"
              variant={wireframe ? 'secondary' : 'ghost-muted'}
              size="icon-toolbar"
              aria-label={wireframeLabel}
              aria-pressed={wireframe}
              onClick={() => setWireframe((value) => !value)}
            >
              <Box className="size-4" />
            </Button>
          </TooltipTrigger>
          <TooltipContent side="bottom">{wireframeLabel}</TooltipContent>
        </Tooltip>
        <Tooltip>
          <TooltipTrigger asChild>
            <Button
              type="button"
              variant={showGrid ? 'secondary' : 'ghost-muted'}
              size="icon-toolbar"
              aria-label={gridLabel}
              aria-pressed={showGrid}
              onClick={() => setShowGrid((value) => !value)}
            >
              <Grid3x3 className="size-4" />
            </Button>
          </TooltipTrigger>
          <TooltipContent side="bottom">{gridLabel}</TooltipContent>
        </Tooltip>
        <Tooltip>
          <TooltipTrigger asChild>
            <Button
              type="button"
              variant="ghost-muted"
              size="icon-toolbar"
              aria-label={resetLabel}
              onClick={resetView}
            >
              <RotateCcw className="size-4" />
            </Button>
          </TooltipTrigger>
          <TooltipContent side="bottom">{resetLabel}</TooltipContent>
        </Tooltip>
      </div>
      <div className="pointer-events-none absolute bottom-3 left-3 flex flex-wrap items-center gap-1.5 rounded-lg border border-border bg-popover/90 px-2.5 py-1 text-xs text-foreground shadow-sm backdrop-blur-sm tabular-nums">
        <span>{dimensionsLabel}</span>
        <span aria-hidden="true" className="text-muted-foreground">
          ·
        </span>
        <span className="text-muted-foreground">{triangleLabel}</span>
        {model.unitsInMm ? (
          <>
            <span aria-hidden="true" className="text-muted-foreground">
              ·
            </span>
            <span className={model.fitsBambuA1Bed ? 'text-muted-foreground' : 'text-destructive'}>
              {model.fitsBambuA1Bed
                ? t('components.native-chat.model3d.fitsA1Bed', 'Fits A1 bed')
                : t('components.native-chat.model3d.exceedsA1Bed', 'Exceeds 256 mm A1 bed')}
            </span>
          </>
        ) : null}
      </div>
    </div>
  )
}
