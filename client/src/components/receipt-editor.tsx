import { useMemo, useState } from "react"
import { Loader2, Plus, Trash2 } from "lucide-react"
import { ReceiptPreview } from "@/components/receipt-preview"
import { Button } from "@/components/ui/button"
import { Card } from "@/components/ui/card"
import { Separator } from "@/components/ui/separator"
import { updateReceipt } from "@/lib/api"
import { formatPaise } from "@/lib/format"
import { paiseToRupeeInput, parseRupeeInput } from "@/lib/money"
import { cn } from "@/lib/utils"
import type { ReceiptDetail, ReceiptUpdate } from "@/types/receipt"

type DraftItem = {
  key: string
  name: string
  quantity: string
  price: string
}

type Draft = {
  merchant: string
  date: string
  subtotal: string
  tax: string
  total: string
  items: DraftItem[]
}

const fieldClass =
  "w-full rounded-lg border bg-background px-3 py-2 text-sm outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50 aria-invalid:border-destructive"

const QUANTITY = /^\d+(\.\d{1,3})?$/

/**
 * Purpose: Copy the saved receipt into text fields. Paise become rupee strings here.
 * Called by: ReceiptEditor on open, and only then. Cancel throws this copy away.
 * Data source: The detail response.
 * Awaits: Nothing.
 */
function draftFromReceipt(receipt: ReceiptDetail): Draft {
  return {
    merchant: receipt.merchant ?? "",
    date: receipt.date ?? "",
    subtotal: paiseToRupeeInput(receipt.subtotal),
    tax: paiseToRupeeInput(receipt.tax),
    total: paiseToRupeeInput(receipt.total),
    items: receipt.items.map((item) => ({
      key: item.id,
      name: item.name,
      quantity: item.quantity ?? "",
      price: paiseToRupeeInput(item.price),
    })),
  }
}

/**
 * Purpose: Build the PATCH body, or name the first field that cannot be sent.
 * Called by: ReceiptEditor, when Save is pressed.
 * Data source: The draft. Money is parsed with string math, not floating point.
 * Awaits: Nothing.
 * Downstream calls: parseRupeeInput.
 */
function toUpdate(draft: Draft): { ok: true; body: ReceiptUpdate } | { ok: false; message: string } {
  const subtotal = parseRupeeInput(draft.subtotal)
  const tax = parseRupeeInput(draft.tax)
  const total = parseRupeeInput(draft.total)
  if (!subtotal.ok || !tax.ok || !total.ok) {
    return { ok: false, message: "Amounts must look like 10.50. Leave a box empty if it is unknown." }
  }

  const items: ReceiptUpdate["items"] = []
  for (const item of draft.items) {
    const name = item.name.trim()
    if (name.length === 0) {
      return { ok: false, message: "Every line item needs a name, or remove the row." }
    }
    const quantity = item.quantity.trim()
    if (quantity.length > 0 && !QUANTITY.test(quantity)) {
      return { ok: false, message: "Quantity must be a number such as 1 or 1.5." }
    }
    const price = parseRupeeInput(item.price)
    if (!price.ok) {
      return { ok: false, message: "Line amounts must look like 10.50. Leave a box empty if it is unknown." }
    }
    items.push({
      name,
      quantity: quantity.length === 0 ? null : quantity,
      price: price.paise,
    })
  }

  return {
    ok: true,
    body: {
      merchant: draft.merchant.trim(),
      date: draft.date.trim() === "" ? null : draft.date.trim(),
      subtotal: subtotal.paise,
      tax: tax.paise,
      total: total.paise,
      items,
    },
  }
}

/**
 * Purpose: Sum line prices when every line has a price, so the note can compare them to the subtotal.
 * Called by: ReceiptEditor. A blank or invalid price skips the note. Nothing is written back.
 * Data source: The draft.
 * Awaits: Nothing.
 */
function lineSumPaise(draft: Draft): number | null {
  let sum = 0
  for (const item of draft.items) {
    const price = parseRupeeInput(item.price)
    if (!price.ok || price.paise === null) {
      return null
    }
    sum += price.paise
  }
  return sum
}

type ReceiptEditorProps = {
  receipt: ReceiptDetail
  onCancel: () => void
  onSaved: (receipt: ReceiptDetail) => void
}

/**
 * Purpose: Edit one finished receipt and save the whole correction.
 * Called by: ReceiptsPage, after Edit is pressed on a DONE receipt.
 * Data source: The detail response, copied into local state. Save sends PATCH /api/receipts/:id.
 * Awaits: updateReceipt. The form stays as-is until the server accepts it. Cancel does not call the server.
 */
export function ReceiptEditor({ receipt, onCancel, onSaved }: ReceiptEditorProps) {
  const [draft, setDraft] = useState<Draft>(() => draftFromReceipt(receipt))
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [nextKey, setNextKey] = useState(0)

  const mismatch = useMemo(() => {
    const subtotal = parseRupeeInput(draft.subtotal)
    const sum = lineSumPaise(draft)
    if (!subtotal.ok || subtotal.paise === null || sum === null || sum === subtotal.paise) {
      return null
    }
    return `Line items add up to ${formatPaise(sum)}. Subtotal stays ${formatPaise(subtotal.paise)} until you change it.`
  }, [draft])

  function updateItem(key: string, patch: Partial<DraftItem>) {
    setDraft((current) => ({
      ...current,
      items: current.items.map((item) => (item.key === key ? { ...item, ...patch } : item)),
    }))
  }

  async function save() {
    const parsed = toUpdate(draft)
    if (!parsed.ok) {
      setError(parsed.message)
      return
    }
    setSaving(true)
    setError(null)
    const result = await updateReceipt(receipt.id, parsed.body)
    setSaving(false)
    if (!result.ok) {
      setError(result.message)
      return
    }
    onSaved(result.data)
  }

  return (
    <div className="grid grid-cols-1 items-start gap-4 lg:grid-cols-[minmax(0,5fr)_minmax(0,7fr)]">
      <ReceiptPreview previewUrl={receipt.imageUrl} />

      <Card className="gap-0 py-0">
        <div className="px-6 pt-6 pb-5">
          <p className="text-xs text-muted-foreground">Correct the extracted values</p>
          <p className="mt-2 text-sm leading-relaxed text-muted-foreground">
            Subtotal, tax, and total are saved exactly as you enter them. Changing a line does not change those three.
          </p>
        </div>

        <Separator />

        <div className="grid grid-cols-1 gap-4 px-6 py-5 sm:grid-cols-2">
          <label className="block min-w-0 text-xs text-muted-foreground">
            Merchant
            <input
              value={draft.merchant}
              onChange={(event) => setDraft((current) => ({ ...current, merchant: event.target.value }))}
              className={cn(fieldClass, "mt-1.5")}
              maxLength={200}
            />
          </label>
          <label className="block min-w-0 text-xs text-muted-foreground">
            Date
            <input
              type="date"
              value={draft.date}
              onChange={(event) => setDraft((current) => ({ ...current, date: event.target.value }))}
              className={cn(fieldClass, "mt-1.5")}
            />
          </label>
        </div>

        <Separator />

        <section className="px-6 py-5" aria-labelledby="edit-items-heading">
          <div className="flex items-center justify-between gap-3">
            <h3 id="edit-items-heading" className="text-xs text-muted-foreground">
              Line items
            </h3>
            <Button
              type="button"
              variant="outline"
              size="sm"
              className="rounded-lg"
              disabled={draft.items.length >= 50}
              onClick={() => {
                const key = `new-${nextKey}`
                setNextKey((value) => value + 1)
                setDraft((current) => ({
                  ...current,
                  items: [...current.items, { key, name: "", quantity: "", price: "" }],
                }))
              }}
            >
              <Plus strokeWidth={2} />
              Add item
            </Button>
          </div>

          {draft.items.length === 0 ? (
            <p className="mt-3 text-sm text-muted-foreground/70">No line items.</p>
          ) : (
            <ul className="mt-3 space-y-3">
              {draft.items.map((item) => (
                <li key={item.key} className="grid grid-cols-1 gap-2 rounded-lg border p-3 sm:grid-cols-[minmax(0,1fr)_5rem_7rem_auto]">
                  <label className="min-w-0 text-xs text-muted-foreground">
                    Name
                    <input
                      value={item.name}
                      onChange={(event) => updateItem(item.key, { name: event.target.value })}
                      className={cn(fieldClass, "mt-1")}
                      maxLength={200}
                    />
                  </label>
                  <label className="text-xs text-muted-foreground">
                    Qty
                    <input
                      value={item.quantity}
                      onChange={(event) => updateItem(item.key, { quantity: event.target.value })}
                      inputMode="decimal"
                      className={cn(fieldClass, "mt-1")}
                    />
                  </label>
                  <label className="text-xs text-muted-foreground">
                    Amount
                    <input
                      value={item.price}
                      onChange={(event) => updateItem(item.key, { price: event.target.value })}
                      inputMode="decimal"
                      className={cn(fieldClass, "mt-1")}
                    />
                  </label>
                  <Button
                    type="button"
                    variant="ghost"
                    size="icon-sm"
                    className="mt-5 rounded-lg text-muted-foreground"
                    aria-label={`Remove ${item.name || "line item"}`}
                    onClick={() =>
                      setDraft((current) => ({
                        ...current,
                        items: current.items.filter((entry) => entry.key !== item.key),
                      }))
                    }
                  >
                    <Trash2 strokeWidth={1.75} />
                  </Button>
                </li>
              ))}
            </ul>
          )}
        </section>

        <Separator />

        <div className="space-y-3 px-6 py-5">
          <MoneyField
            label="Subtotal"
            value={draft.subtotal}
            onChange={(subtotal) => setDraft((current) => ({ ...current, subtotal }))}
          />
          <MoneyField label="Tax" value={draft.tax} onChange={(tax) => setDraft((current) => ({ ...current, tax }))} />
          <MoneyField
            label="Total"
            value={draft.total}
            onChange={(total) => setDraft((current) => ({ ...current, total }))}
          />
          {mismatch !== null && <p className="text-[13px] leading-relaxed text-muted-foreground">{mismatch}</p>}
        </div>

        {error !== null && (
          <p role="alert" className="px-6 pb-2 text-sm text-destructive">
            {error}
          </p>
        )}

        <div className="flex justify-end gap-2 border-t px-6 py-4">
          <Button type="button" variant="ghost" size="sm" className="rounded-lg" onClick={onCancel} disabled={saving}>
            Cancel
          </Button>
          <Button type="button" size="sm" className="rounded-lg" onClick={() => void save()} disabled={saving}>
            {saving && <Loader2 className="animate-spin" strokeWidth={2} />}
            {saving ? "Saving" : "Save"}
          </Button>
        </div>
      </Card>
    </div>
  )
}

function MoneyField({ label, value, onChange }: { label: string; value: string; onChange: (value: string) => void }) {
  return (
    <label className="flex items-center justify-between gap-4 text-sm">
      <span className="text-muted-foreground">{label}</span>
      <input
        value={value}
        onChange={(event) => onChange(event.target.value)}
        inputMode="decimal"
        className={cn(fieldClass, "max-w-40 text-right tabular-nums")}
      />
    </label>
  )
}
