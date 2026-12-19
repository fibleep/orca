// @vitest-environment happy-dom
import { cleanup, fireEvent, render } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import type { PanZoomViewport } from '@/components/editor/viewer-viewport/use-pan-zoom-viewport'
import { NativeChatMediaViewerDock } from './NativeChatMediaViewerChrome'

// oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: the dock reads only these fields.
const PAN_ZOOM = {
  scale: 1,
  zoom: 1,
  isFitted: true,
  canZoomIn: true,
  fit: () => {},
  zoomBy: () => {},
  showActualSize: () => {}
} as unknown as PanZoomViewport

function dock(
  video: boolean,
  onFreezeTop: (top: number | null) => void,
  options?: { transport?: React.ReactNode; onOpenInEditor?: () => void }
) {
  return render(
    <NativeChatMediaViewerDock
      title="clip"
      src="orca-media://clip"
      isVideo={video}
      panZoom={PAN_ZOOM}
      annotating={false}
      canAnnotate
      panelHidden={false}
      noteCount={0}
      step={null}
      annotateReason={null}
      annotateHidden={false}
      pictureBottom={video ? null : 200}
      onFreezeTop={onFreezeTop}
      onAnnotate={() => {}}
      onShowNotes={() => {}}
      onOpenInEditor={options?.onOpenInEditor}
      {...(video
        ? {
            notice: null,
            transport: options && 'transport' in options ? options.transport : <div />
          }
        : {})}
    />
  )
}

afterEach(cleanup)

it('a video’s dock stays at the bottom when the pointer uses it, an image’s holds still', () => {
  const videoFreeze = vi.fn()
  const videoDock = dock(true, videoFreeze)
  fireEvent.pointerDown(videoDock.getByRole('group'), { pointerType: 'touch' })
  // Held, its taller stack would sit over the notes sheet once that shrinks the stage.
  expect(videoFreeze).not.toHaveBeenCalled()
  videoDock.unmount()

  const imageFreeze = vi.fn()
  const imageDock = dock(false, imageFreeze)
  fireEvent.pointerDown(imageDock.getByRole('group'), { pointerType: 'touch' })
  expect(imageFreeze).toHaveBeenCalledTimes(1)
})

it('hides Copy image and Download on loading or broken videos even without transport', () => {
  const loadingVideo = dock(true, () => {}, { transport: null, onOpenInEditor: () => {} })
  expect(loadingVideo.getByRole('button', { name: 'Open in editor' })).toBeTruthy()
  expect(loadingVideo.queryByRole('button', { name: 'Copy image' })).toBeNull()
  expect(loadingVideo.queryByRole('link', { name: 'Download' })).toBeNull()
  loadingVideo.unmount()

  const imageWithEditor = dock(false, () => {}, { onOpenInEditor: () => {} })
  expect(imageWithEditor.getByRole('button', { name: 'Copy image' })).toBeTruthy()
  expect(imageWithEditor.getByRole('link', { name: 'Download' })).toBeTruthy()
  expect(imageWithEditor.getByRole('button', { name: 'Open in editor' })).toBeTruthy()
})
