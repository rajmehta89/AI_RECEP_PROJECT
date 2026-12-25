import Image from 'next/image'

export default function BrandMark({ size = 36 }: { size?: number }) {
  return (
    <Image unoptimized src="/icon.svg" width={size} height={size} alt="" aria-hidden="true" className="shrink-0" />
  )
}
