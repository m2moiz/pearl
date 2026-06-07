// Action under the confirmed-appointment message: upload the resident's blood-test
// result PDF (which is then analysed). Cancel / Reschedule were removed — upload is
// the only next step.
export default function BookingActions({ onUpload }) {
  function onFile(e) {
    const f = e.target.files?.[0]
    if (f) onUpload(f)
    e.target.value = '' // allow re-uploading the same file
  }

  return (
    <div className="animate-rise">
      <label
        className="inline-flex w-full cursor-pointer items-center justify-center gap-2 rounded-full bg-heal-green px-4 py-3 text-[14px] font-semibold text-white
                   shadow-soft transition-all duration-150 hover:-translate-y-0.5 hover:bg-heal-greenDark hover:shadow-lift active:translate-y-0 active:scale-[0.99]"
      >
        <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
          <path d="M12 16V4m0 0L8 8m4-4l4 4M5 20h14" strokeLinecap="round" strokeLinejoin="round" />
        </svg>
        Upload blood test results
        <input type="file" accept="application/pdf,.pdf" className="hidden" onChange={onFile} />
      </label>
    </div>
  )
}
