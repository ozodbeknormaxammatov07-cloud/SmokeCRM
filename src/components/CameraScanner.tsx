import { useEffect, useRef, useState } from 'react'
import { cleanCode } from '../lib/scanner'

type Props = { onScan: (code: string) => void; onClose: () => void }

export default function CameraScanner({ onScan, onClose }: Props) {
  const dialog = useRef<HTMLDialogElement>(null)
  const video = useRef<HTMLVideoElement>(null)
  const [error, setError] = useState('')
  const [attempt, setAttempt] = useState(0)
  const actions = useRef({ onScan, onClose })
  actions.current = { onScan, onClose }

  useEffect(() => {
    const modal = dialog.current!
    const preview = video.current!
    let stopped = false
    let stream: MediaStream | undefined
    let timer: number | undefined
    modal.showModal()

    function stop() {
      stopped = true
      window.clearTimeout(timer)
      stream?.getTracks().forEach(track => track.stop())
      preview.srcObject = null
    }

    function fail(message: string) {
      if (stopped) return
      stop()
      setError(message)
    }

    async function start() {
      if (!navigator.mediaDevices?.getUserMedia) {
        return fail("Kamera uchun HTTPS yoki localhost va kamerali brauzer kerak.")
      }
      try {
        stream = await navigator.mediaDevices.getUserMedia({
          video: { facingMode: { ideal: 'environment' }, width: { ideal: 1280 } },
          audio: false,
        })
        if (stopped) return stop()
        stream.getVideoTracks()[0].onended = () => fail("Kamera uzildi.")
        preview.srcObject = stream
        await preview.play()
      } catch (err) {
        return fail(err instanceof DOMException && err.name === 'NotAllowedError'
          ? "Brauzer sozlamalarida kameraga ruxsat bering."
          : "Kamera ochilmadi. Boshqa ilovalar kameradan foydalanmayotganini tekshiring.")
      }
      if (stopped) return
      try {
        const { decode } = await import('../lib/camera')
        const canvas = document.createElement('canvas')
        const ctx = canvas.getContext('2d', { willReadFrequently: true })!
        const scan = async () => {
          if (stopped) return
          try {
            if (preview.readyState >= 2) {
              const w = preview.videoWidth, h = preview.videoHeight
              const scale = Math.min(1, 1280 / Math.max(w, h))
              const width = Math.round(w * scale), height = Math.round(h * scale)
              if (canvas.width !== width || canvas.height !== height) {
                canvas.width = width
                canvas.height = height
              }
              ctx.drawImage(preview, 0, 0, width, height)
              const code = await decode(ctx.getImageData(0, 0, width, height))
              if (stopped) return
              if (code && cleanCode(code)) {
                stop()
                actions.current.onScan(code)
                return
              }
            }
            timer = window.setTimeout(scan, 150)
          } catch {
            fail("Kodni o'qib bo'lmadi. Qayta urinib ko'ring.")
          }
        }
        void scan()
      } catch {
        fail("Skaner yuklanmadi. Qayta urinib ko'ring.")
      }
    }

    const hide = () => {
      if (document.hidden) {
        stop()
        actions.current.onClose()
      }
    }
    document.addEventListener('visibilitychange', hide)
    // Defer permission requests until after React's development mount check.
    timer = window.setTimeout(start, 0)
    return () => {
      document.removeEventListener('visibilitychange', hide)
      stop()
      modal.close()
    }
  }, [attempt])

  return (
    <dialog ref={dialog} aria-labelledby="camera-title" onCancel={onClose}
      className="m-auto w-[94vw] max-w-md rounded-2xl p-4 text-ink-950 backdrop:bg-black/60">
      <div className="flex items-center justify-between mb-3">
        <h2 id="camera-title" className="font-semibold">Shtrix-kodni skanerlash</h2>
        <button type="button" onClick={onClose} className="px-3 py-2 text-sm">Yopish</button>
      </div>
      <video ref={video} muted playsInline hidden={!!error}
        className="w-full max-h-[55vh] rounded-xl bg-black" />
      {error ? <div role="alert" className="space-y-3">
        <p className="text-red-700">{error}</p>
        <button type="button" className="btn" onClick={() => { setError(''); setAttempt(n => n + 1) }}>
          Qayta urinish
        </button>
      </div> : <p className="mt-3 text-sm text-ink-600">
        Bitta shtrix-kod yoki DataMatrix kodini kameraga to'liq ko'rsating.
      </p>}
    </dialog>
  )
}
