import { useId, useState, type InputHTMLAttributes } from 'react'
import { Eye, EyeOff } from 'lucide-react'

type Props = Omit<InputHTMLAttributes<HTMLInputElement>, 'type'> & { label?: string }

export default function PasswordField({ label = 'Parol', ...props }: Props) {
  const id = useId()
  const [visible, setVisible] = useState(false)
  const Icon = visible ? EyeOff : Eye
  return (
    <>
      <label className="label" htmlFor={id}>{label}</label>
      <div className="relative">
        <input {...props} id={id} type={visible ? 'text' : 'password'} className="field pr-12 [&::-ms-reveal]:hidden" />
        <button
          type="button"
          className="absolute right-0 inset-y-0 w-11 grid place-items-center rounded-lg text-ink-500 hover:text-ink-950 focus-visible:ring-2 focus-visible:ring-ink-500"
          aria-label={visible ? 'Parolni yashirish' : "Parolni ko'rsatish"}
          aria-controls={id}
          onMouseDown={e => e.preventDefault()}
          onClick={() => setVisible(v => !v)}
        >
          <Icon size={19} aria-hidden="true" />
        </button>
      </div>
    </>
  )
}
