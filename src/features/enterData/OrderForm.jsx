import React, { useState } from 'react'
import { useDispatch, useSelector } from 'react-redux'
import { createOrder } from './orderThunk'
import { matchesFormat } from '../wareHouse/wareHouseService'
import { createClient } from '../clients/clientsThunk'
import { calculateOrderTotals } from './orderCalculations'
import { formatOrderSubmitError, validateOrderDraft } from './orderSubmission'
import { extractOrderFromImage, hasOcrApiKey } from './orderOcrService'
import {
  getFormatsForCategory,
  getMaterialSelectionTotals,
  getMaterialsForSelection,
} from './materialSelection'
import {
  CircleDot,
  Cpu,
  HandCoins,
  HelpCircle,
  Image,
  Layers,
  Loader2,
  Monitor,
  PackagePlus,
  PlusCircle,
  Scissors,
  Sparkles,
  User,
  Wrench,
  X,
} from 'lucide-react'

const emptyLine = { categoryId: '', formatId: '', materialId: '', count: '', customMarkup: '' }

const sanitizeNumericInput = (value) => {
  if (value === null || value === undefined) return ''

  const cleaned = String(value)
    .replace(/\s+/g, '')
    .replace(/,/g, '')
    .replace(/[^\d.]/g, '')

  if (!cleaned) return ''

  const [whole, ...decimalParts] = cleaned.split('.')
  const normalizedWhole = whole.replace(/^0+(?=\d)/, '') || '0'
  const normalizedDecimal = decimalParts.length ? `.${decimalParts.join('')}` : ''

  return `${normalizedWhole}${normalizedDecimal}`
}

const formatCurrencyForInput = (value) => {
  if (value === '' || value === null || value === undefined) return ''

  const numericValue = Number(value)
  if (!Number.isFinite(numericValue)) return ''

  return new Intl.NumberFormat('uz-UZ', {
    maximumFractionDigits: 2,
    minimumFractionDigits: 0,
  }).format(numericValue)
}

const formatCurrencyValue = (value) => {
  if (value === '' || value === null || value === undefined) return '0'

  const numericValue = Number(value)
  if (!Number.isFinite(numericValue)) return '0'

  return new Intl.NumberFormat('uz-UZ', {
    maximumFractionDigits: 2,
    minimumFractionDigits: 0,
  }).format(numericValue)
}

const OrderForm = () => {
  const dispatch = useDispatch()
  const { materials = [], categories = [] } = useSelector((state) => state.wareHouse || {})
  const { clients = [] } = useSelector((state) => state.clients || {})
  const { isLoading: isSavingOrder = false } = useSelector((state) => state.orders || {})

  const [form, setForm] = useState({
    client_id: '',
    name: '',
    phone_number: '',
    bazis: '',
    cutting: '',
    kromka: '',
    piercing: '',
    rover: '',
    masterfee: '',
    spares: '',
    anotherexpenses: '',
    overallmoney: '',
  })
  const [lines, setLines] = useState([emptyLine])
  const [open, setOpen] = useState(false)
  const [showNewClientModal, setShowNewClientModal] = useState(false)
  const [submitError, setSubmitError] = useState('')
  const [submitSuccess, setSubmitSuccess] = useState('')
  const [newClientForm, setNewClientForm] = useState({
    name: '',
    phone_number: ''
  })

  // OCR holatlari
  const [ocrFile, setOcrFile] = useState(null)
  const [ocrPreview, setOcrPreview] = useState('')
  const [ocrData, setOcrData] = useState(null)
  const [ocrLoading, setOcrLoading] = useState(false)
  const ocrProvider = hasOcrApiKey() ? 'groq' : null
  const [ocrModalOpen, setOcrModalOpen] = useState(false)


  const handleCurrencyInput = (e) => {
    const { name, value } = e.target
    const parsedValue = sanitizeNumericInput(value)

    setForm((prev) => ({
      ...prev,
      [name]: parsedValue === '' ? '' : Number(parsedValue),
    }))
    setSubmitError('')
    setSubmitSuccess('')
  }

  // OCR: rasmni tanlash
  const handleOcrFileChange = (e) => {
    const file = e.target.files?.[0]
    if (!file) return
    if (!file.type.startsWith('image/')) {
      setSubmitError('Iltimos, rasm faylini tanlang.')
      return
    }
    setOcrFile(file)
    setOcrPreview(URL.createObjectURL(file))
    setSubmitError('')
  }

  // OCR: AI orqali rasmdan ma'lumotlarni ajratish
  const handleOcrExtract = async () => {
    if (!ocrFile) return
    if (!hasOcrApiKey()) {
      setSubmitError('AI Vision API kaliti sozlanmagan. VITE_GROQ_API_KEY ni .env ga kiriting.')
      return
    }
    setOcrLoading(true)
    setSubmitError('')
    try {
      const data = await extractOrderFromImage(ocrFile)
      setOcrData(data)
      setOcrModalOpen(true)
    } catch (err) {
      setSubmitError(err.message || 'OCR xatosi yuz berdi.')
    } finally {
      setOcrLoading(false)
    }
  }

  // OCR: ajratilgan ma'lumotlarni forma ga qo'llash
  const applyOcrData = () => {
    if (!ocrData) return

    const nextForm = { ...form }
    let hasChanges = false

    // Mijoz ismi va telefon
    if (ocrData.client_name) {
      nextForm.name = String(ocrData.client_name)
      hasChanges = true
    }
    if (ocrData.phone_number) {
      nextForm.phone_number = String(ocrData.phone_number)
      hasChanges = true
    }
    if (ocrData.opening_paid != null && Number(ocrData.opening_paid) !== 0) {
      nextForm.overallmoney = String(ocrData.opening_paid)
      hasChanges = true
    }

    // Xizmatlar va qo'shimcha xarajatlar (services ichida barchasi)
    const serviceMap = {
      bazis: 'bazis',
      cutting: 'cutting',
      kromka: 'kromka',
      piercing: 'piercing',
      rover: 'rover',
      masterfee: 'masterfee',
      sparas: 'spares',
      anotherexpenses: 'anotherexpenses',
    }
    if (ocrData.services) {
      for (const [ocrKey, formKey] of Object.entries(serviceMap)) {
        const value = ocrData.services[ocrKey]
        if (value != null && Number(value) !== 0) {
          nextForm[formKey] = String(value)
          hasChanges = true
        }
      }
    }

    if (hasChanges) {
      setForm(nextForm)
    }

    // Materiallarni ombordagi materiallarga moslashtirib, qatorlarga qo'shish
    const normalize = (value) => String(value || '').toLowerCase().replace(/\s+/g, ' ').trim()
    const ocrMaterials = Array.isArray(ocrData.materials) ? ocrData.materials : []
    const matchedLines = []

    for (const ocrMaterial of ocrMaterials) {
      const searchName = normalize(ocrMaterial?.material_name)
      if (!searchName) continue

      // Ombordagi materialni nom bo'yicha qidirish (ikki tomonlama qismiy moslik)
      const item = materials.find((material) => {
        const materialName = normalize(material.name)
        return materialName && (searchName.includes(materialName) || materialName.includes(searchName))
      })
      if (!item) continue

      const formats = getFormatsForCategory(categories, item.category_id)

      // Format: avval materialning o'z format_id/format nomi, keyin OCR format_name bo'yicha
      let formatId = item.format_id ?? null
      if (!formatId && item.format) {
        const byLegacy = formats.find((f) => normalize(f.name) === normalize(item.format))
        formatId = byLegacy?.id ?? null
      }
      if (!formatId && ocrMaterial?.format_name) {
        const formatSearch = normalize(ocrMaterial.format_name)
        const byName = formats.find((f) => {
          const fName = normalize(f.name)
          return fName && (formatSearch.includes(fName) || fName.includes(formatSearch))
        })
        formatId = byName?.id ?? null
      }

      matchedLines.push({
        categoryId: item.category_id ?? '',
        formatId: formatId ?? '',
        materialId: item.id,
        count: ocrMaterial?.count != null ? String(ocrMaterial.count) : '',
        customMarkup: '',
      })
    }

    if (matchedLines.length > 0) {
      setLines((prev) => [...prev.filter((line) => line.materialId || line.categoryId), ...matchedLines])
      setOpen(true)
    }

    setOcrModalOpen(false)
    setSubmitSuccess('Ma’lumotlar rasmdan avtomatik kiritildi. Iltimos, tekshirib saqlang.')
  }

  const clearOcr = () => {
    setOcrFile(null)
    setOcrPreview('')
    setOcrData(null)
    setOcrLoading(false)
    setSubmitError('')
  }

  const handleClientChange = (e) => {
    const clientId = e.target.value
    const selectedClient = clients.find(c => String(c.id) === String(clientId))
    setForm({
      ...form,
      client_id: clientId,
      name: selectedClient?.name || '',
      phone_number: selectedClient?.phone_number || ''
    })
    setSubmitError('')
  }

  const handleAddNewClient = async (e) => {
    e.preventDefault()
    if (!newClientForm.name.trim()) {
      setSubmitError('Mijoz ismini kiriting.')
      return
    }

    try {
      const data = await dispatch(createClient({
          name: newClientForm.name.trim(),
          phone_number: newClientForm.phone_number || null
      })).unwrap()

      setForm({
        ...form,
        client_id: data.id,
        name: data.name,
        phone_number: data.phone_number || ''
      })
      setShowNewClientModal(false)
      setNewClientForm({ name: '', phone_number: '' })
      setSubmitError('')
      setSubmitSuccess('')
    } catch (err) {
      setSubmitError(formatOrderSubmitError(err))
    }
  }

  const selectedLines = lines
    .map((line) => {
      const category = categories.find((c) => String(c.id) === String(line.categoryId))
      const format = category?.formats?.find((f) => String(f.id) === String(line.formatId))
      const item = materials.find((m) => String(m.id) === String(line.materialId))
      const matchesSelection = getMaterialsForSelection(
        materials,
        line.categoryId,
        line.formatId,
        category?.formats,
      ).some((material) => String(material.id) === String(line.materialId))
      if (!item || !line.count || !matchesSelection) return null
      const itemFormat = category?.formats?.find((candidate) => matchesFormat(item, candidate))
      const resolvedFormat = format || itemFormat
      const count = Number(line.count)
      const costPrice = Number(item.cost_price || 0)
      const hasInventorySalePrice = item.sell_price !== null && item.sell_price !== undefined
      const basePrice = hasInventorySalePrice
        ? Number(item.sell_price)
        : Number(resolvedFormat?.default_price ?? costPrice)
      const inventoryMarkup = item.markup_price !== null && item.markup_price !== undefined
        ? Number(item.markup_price ?? (basePrice - costPrice))
        : basePrice - costPrice
      const unitMarkup = line.customMarkup !== ''
        ? Number(line.customMarkup)
        : inventoryMarkup
      const price = costPrice + unitMarkup
      return {
        material_id: item.id,
        material_name: [category?.name || '', item.name, resolvedFormat?.name].filter(Boolean).join(' · '),
        count,
        price,
        unit_markup: unitMarkup,
        totalPrice: count * price,
        cost_price: costPrice,
        stock: Number(item.stock_count || 0),
        name: item.name,
        format_id: resolvedFormat?.id,
        format_name: resolvedFormat?.name,
      }
    })
    .filter(Boolean)

  const {
    totalCosts,
    profit: livePayoff,
    paymentsReceived: customerReceived,
  } = calculateOrderTotals(form, selectedLines)
  const materialTotals = getMaterialSelectionTotals(selectedLines)

  const handleSubmit = async (e) => {
    e.preventDefault()
    setSubmitError('')
    setSubmitSuccess('')

    const validationError = validateOrderDraft({
      form,
      lines,
      categories,
      materials,
    })
    if (validationError) {
      setSubmitError(validationError)
      return
    }

    try {
      const result = await dispatch(
        createOrder({
          ...form,
          materials: selectedLines,
        }),
      ).unwrap()
      setSubmitSuccess(`Buyurtma #${result.id} Supabase’da saqlandi.`)
      setForm({
        client_id: '',
        name: '',
        phone_number: '',
        bazis: '',
        cutting: '',
        kromka: '',
        piercing: '',
        rover: '',
        masterfee: '',
        spares: '',
        anotherexpenses: '',
        overallmoney: '',
      })
      setLines([emptyLine])
      setOpen(false)
    } catch (error) {
      setSubmitError(formatOrderSubmitError(error))
    }
  }

  return (
    <>
    <form
      noValidate
      onSubmit={handleSubmit}
      className="bg-white rounded-lg border border-slate-200 shadow-xs text-slate-700 font-sans h-full flex flex-col"
    >
      <div className="p-4 border-b border-slate-100 flex items-center justify-between bg-white">
        <div className="flex items-center gap-2">
          <PlusCircle className="w-4 h-4 text-slate-700" />
          <h2 className="text-sm font-bold text-slate-800">Yangi buyurtma</h2>
        </div>
      </div>

      <div className="p-3 sm:p-4 space-y-3 flex-1 overflow-y-auto">
        {submitError && (
          <div role="alert" className="rounded-md border border-rose-200 bg-rose-50 px-3 py-2 text-xs text-rose-800">
            {submitError}
          </div>
        )}
        {submitSuccess && (
          <div role="status" className="rounded-md border border-emerald-200 bg-emerald-50 px-3 py-2 text-xs text-emerald-800">
            {submitSuccess}
          </div>
        )}
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <div className="space-y-1">
            <label className="text-[11px] font-bold text-slate-500 uppercase tracking-wide flex items-center gap-1.5">
              <User className="w-3.5 h-3.5 text-slate-400" />
              Mijoz
            </label>
            <div className="flex gap-2">
              <select
                value={form.client_id}
                onChange={handleClientChange}
                className="flex-1 bg-white border border-slate-200 focus:border-blue-500 outline-none rounded-md px-3 py-1.5 text-xs"
              >
                <option value="">Mijoz tanlang</option>
                {clients.map((client) => (
                  <option key={client.id} value={client.id}>
                    {client.name} {client.phone_number ? `(${client.phone_number})` : ''}
                  </option>
                ))}
              </select>
              <button
                type="button"
                onClick={() => setShowNewClientModal(true)}
                className="bg-emerald-600 hover:bg-emerald-700 text-white px-3 py-1.5 rounded-md text-xs font-medium"
                title="Yangi mijoz qo'shish"
              >
                <PlusCircle className="w-4 h-4" />
              </button>
            </div>
          </div>
          <div className="space-y-1">
            <label className="text-[11px] font-bold text-slate-500 uppercase tracking-wide flex items-center gap-1.5">
              <HandCoins className="w-3.5 h-3.5 text-slate-400" />
              Mijoz bergan jami pul (so‘m)
            </label>
            <input
              value={formatCurrencyForInput(form.overallmoney)}
              name="overallmoney"
              onChange={handleCurrencyInput}
              placeholder="0"
              type="text"
              inputMode="numeric"
              className="w-full bg-white border border-slate-200 focus:border-blue-500 outline-none rounded-md px-3 py-1.5 text-xs font-bold"
            />
          </div>
        </div>

        {/* OCR: Rasm yuklash va AI orqali o'qish */}
        <div className="bg-slate-50 rounded-lg border border-slate-200 p-3">
          <div className="flex items-center justify-between mb-2">
            <label className="text-[11px] font-bold text-slate-500 uppercase tracking-wide flex items-center gap-1.5">
              <Image className="w-3.5 h-3.5 text-blue-600" />
              AI orqali rasmga olish (OCR)
            </label>
            {ocrProvider ? (
              <span className="text-[10px] bg-blue-100 text-blue-700 px-2 py-0.5 rounded">AI: {ocrProvider}</span>
            ) : (
              <span className="text-[10px] bg-rose-100 text-rose-700 px-2 py-0.5 rounded">API kalit yo‘q</span>
            )}
          </div>

          <div className="flex gap-2">
            <input
              type="file"
              accept="image/*"
              onChange={handleOcrFileChange}
              className="sr-only"
              id="ocr-file-input"
            />
            <label
              htmlFor="ocr-file-input"
              onClick={() => document.getElementById('ocr-file-input')?.click()}
              className={`flex-1 bg-white border rounded-md px-3 py-2 text-xs text-center cursor-pointer transition-all ${
                ocrFile
                  ? 'border-blue-500 bg-blue-50 text-blue-700'
                  : 'border-slate-200 text-slate-500 hover:border-slate-300'
              }`}
            >
              {ocrFile ? 'Rasm tanlandi' : 'Rasm yuklash'}
            </label>

            <button
              onClick={handleOcrExtract}
              disabled={ocrLoading || !ocrFile || !ocrProvider}
              className={`px-3 py-2 rounded-md text-xs font-semibold transition-all disabled:opacity-50 ${
                ocrLoading
                  ? 'bg-slate-200 text-slate-400 cursor-not-allowed'
                  : ocrFile && ocrProvider
                    ? 'bg-blue-600 text-white hover:bg-blue-700'
                    : 'bg-slate-100 text-slate-400'
              }`}
            >
              {ocrLoading ? (
                <Loader2 className="w-3.5 h-3.5" />
              ) : (
                'AI orqali o‘qish'
              )}
            </button>
          </div>

          {ocrPreview && (
            <div className="mt-2">
              <img
                src={ocrPreview}
                alt="OCR preview"
                className="w-full h-32 object-cover rounded-md border border-slate-200 bg-slate-100"
              />
              <button
                type="button"
                onClick={clearOcr}
                className="mt-1 text-[10px] text-rose-500 hover:text-rose-700 underline"
              >
                Rasmni olib tashlash
              </button>
            </div>
          )}
        </div>

        <hr className="border-slate-100" />

        <div>
          <div className="flex items-center justify-between mb-2.5">
            <p className="text-[11px] font-bold text-slate-500 uppercase tracking-wide">
                Materiallar va xizmatlar
            </p>
            <button
              type="button"
              onClick={() => setOpen(!open)}
              className="flex items-center gap-1 text-[11px] font-semibold text-blue-600 bg-blue-50 hover:bg-blue-100 px-2.5 py-1 rounded-md"
            >
              {open ? <X className="w-3 h-3" /> : <PackagePlus className="w-3 h-3" />}
              {open ? 'Material tanlashni yopish' : 'Ombordan material qo‘shish'}
            </button>
          </div>

          {open && (
            <div className="mb-3 p-3 bg-slate-50 rounded-md border border-slate-200 space-y-2">
              {lines.map((line, index) => {
                const category = categories.find((c) => String(c.id) === String(line.categoryId))
                const formats = getFormatsForCategory(categories, line.categoryId)
                const selectedFormat = formats.find((f) => String(f.id) === String(line.formatId))
                const availableMaterials = getMaterialsForSelection(
                  materials,
                  line.categoryId,
                  line.formatId,
                  formats,
                )
                const item = availableMaterials.find((material) =>
                  String(material.id) === String(line.materialId)
                )
                const costPrice = Number(item?.cost_price || 0)
                const hasInventorySalePrice = item?.sell_price !== null && item?.sell_price !== undefined
                const basePrice = hasInventorySalePrice
                  ? Number(item.sell_price)
                  : Number(selectedFormat?.default_price ?? costPrice)
                const inventoryMarkup = item?.markup_price !== null && item?.markup_price !== undefined
                  ? Number(item.markup_price ?? (basePrice - costPrice))
                  : basePrice - costPrice
                const unitMarkup = line.customMarkup !== ''
                  ? Number(line.customMarkup)
                  : inventoryMarkup
                const price = costPrice + unitMarkup
                const total = Number(line.count || 0) * price

                return (
                  <div key={index} className="p-2 bg-white rounded border border-slate-200 space-y-2">
                    <div className="grid grid-cols-12 gap-2 items-center">
                      <select
                        value={line.categoryId}
                        onChange={(e) => {
                          const next = [...lines]
                          next[index] = { ...next[index], categoryId: e.target.value, formatId: '', materialId: '', customMarkup: '' }
                          setLines(next)
                        }}
                        className="col-span-7 border border-slate-200 rounded p-1.5 text-xs bg-white"
                      >
                        <option value="">Kategoriya tanlang</option>
                        {categories.map((cat) => (
                          <option key={cat.id} value={cat.id}>
                            {cat.name}
                          </option>
                        ))}
                      </select>
                      <input
                        type="number"
                        min="1"
                        step="1"
                        max={item?.stock_count || undefined}
                        value={line.count}
                        onChange={(e) => {
                          const next = [...lines]
                          next[index] = { ...next[index], count: e.target.value }
                          setLines(next)
                        }}
                        placeholder="Soni (dona)"
                        className="col-span-2 border border-slate-200 rounded p-1.5 text-xs"
                      />
                      <div className="col-span-3 text-right">
                        <p className="text-[10px] text-slate-400">Jami (so‘m)</p>
                        <p className="text-xs font-bold text-blue-600">
                          {total ? `${total.toLocaleString('uz-UZ')} so‘m` : '0 so‘m'}
                        </p>
                      </div>
                    </div>

                    {category && (
                      <div className="grid grid-cols-12 gap-2 items-center">
                        {formats.length > 0 && (
                          <select
                            value={line.formatId}
                            onChange={(e) => {
                              const next = [...lines]
                              next[index] = { ...next[index], formatId: e.target.value, materialId: '', customMarkup: '' }
                              setLines(next)
                            }}
                            className="col-span-7 border border-slate-200 rounded p-1.5 text-xs bg-white"
                          >
                            <option value="">Format tanlang (ixtiyoriy)</option>
                            {formats.map((fmt) => (
                              <option key={fmt.id} value={fmt.id}>
                                {fmt.name}
                              </option>
                            ))}
                          </select>
                        )}
                        <select
                          disabled={!category || (formats.length > 0 && !line.formatId)}
                          value={line.materialId}
                          onChange={(e) => {
                            const next = [...lines]
                            next[index] = { ...next[index], materialId: e.target.value, customMarkup: '' }
                            setLines(next)
                          }}
                          className={`${formats.length > 0 ? 'col-span-7' : 'col-span-12'} border border-slate-200 rounded p-1.5 text-xs bg-white`}
                        >
                          <option value="">
                            {!category
                              ? 'Avval kategoriya tanlang'
                              : formats.length > 0 && !line.formatId
                                ? 'Avval format tanlang'
                                : 'Material tanlang'}
                          </option>
                          {availableMaterials.map((material) => (
                            <option key={material.id} value={material.id}>
                              {material.name} · {material.stock_count} dona
                            </option>
                          ))}
                        </select>
                        <input
                          type="number"
                          min={-costPrice}
                          value={line.customMarkup !== '' ? line.customMarkup : (item ? String(inventoryMarkup) : '')}
                          onChange={(e) => {
                            const next = [...lines]
                            next[index] = { ...next[index], customMarkup: e.target.value }
                            setLines(next)
                          }}
                          placeholder={`Ustama (olish ${costPrice.toLocaleString('uz-UZ')})`}
                          className="col-span-7 border border-slate-200 rounded p-1.5 text-xs"
                        />
                        <div className="col-span-5 text-right">
                          <p className="text-[10px] text-slate-400">Sotish / dona (so‘m)</p>
                          <p className="text-xs font-semibold text-slate-600">
                            {price.toLocaleString('uz-UZ')} so‘m
                          </p>
                          <p className="text-[10px] text-emerald-600">
                            Ustama: {unitMarkup.toLocaleString('uz-UZ')} so‘m
                          </p>
                        </div>
                      </div>
                    )}
                    {category && formats.length > 0 && !selectedFormat && (
                      <p className="text-[10px] text-slate-500">Materialni ko‘rish uchun format tanlang.</p>
                    )}
                    {selectedFormat && availableMaterials.length === 0 && (
                      <p className="text-[10px] text-slate-500">Bu formatda material yo‘q.</p>
                    )}

                    {index > 0 && (
                      <button
                        type="button"
                        onClick={() => {
                          const next = lines.filter((_, i) => i !== index)
                          setLines(next)
                        }}
                        className="text-[10px] text-rose-600 hover:text-rose-700"
                      >
                        - O'chirish
                      </button>
                    )}
                  </div>
                )
              })}
              <button
                type="button"
                onClick={() => setLines([...lines, emptyLine])}
                className="text-[11px] font-semibold text-blue-600 hover:text-blue-700"
              >
                + Yana material
              </button>
            </div>
          )}
          {materialTotals.quantity > 0 && (
            <div className="mt-2 flex items-center justify-between rounded-md border border-blue-100 bg-blue-50 px-3 py-2 text-xs">
              <span className="font-medium text-slate-600">
                Materiallar: {materialTotals.quantity.toLocaleString('uz-UZ')} dona
              </span>
              <span className="font-bold text-blue-700">
                Jami: {materialTotals.saleTotal.toLocaleString('uz-UZ')} so‘m
              </span>
            </div>
          )}

          <div className="grid grid-cols-2 sm:grid-cols-3 gap-2">
            {[
              ['bazis', 'Bazis', Layers],
              ['cutting', 'Arra', Scissors],
              ['kromka', 'Kromka', Sparkles],
              ['piercing', 'Teshish', CircleDot],
              ['rover', 'Rover', Monitor],
            ].map(([name, label, Icon]) => (
              <div key={name} className="space-y-1">
                <label className="text-[11px] font-medium text-slate-600 flex items-center gap-1">
                  <Icon className="w-3 h-3 text-slate-400" /> {label} (so‘m)
                </label>
                <input
                  value={formatCurrencyForInput(form[name])}
                  name={name}
                  onChange={handleCurrencyInput}
                  placeholder="0"
                  type="text"
                  inputMode="numeric"
                  className="w-full bg-white border border-slate-200 focus:border-blue-500 outline-none rounded-md px-2.5 py-1.5 text-xs"
                />
              </div>
            ))}
          </div>
          <div className="mt-4 border-t border-slate-100 pt-3">
            <p className="mb-2 text-[11px] font-bold text-slate-500 uppercase tracking-wide">
              Qo'shimcha xarajatlar (sof foydadan chiqariladi)
            </p>
            <div className="grid grid-cols-2 sm:grid-cols-3 gap-2">
              {[
                ['masterfee', 'Usta haqi', Wrench],
                ['spares', 'Zapchast xarajati', Cpu],
                ['anotherexpenses', 'Boshqa xarajat', HelpCircle],
              ].map(([name, label, Icon]) => (
                <div key={name} className="space-y-1">
                  <label className="text-[11px] font-medium text-slate-600 flex items-center gap-1">
                    <Icon className="w-3 h-3 text-slate-400" /> {label} (so'm)
                  </label>
                  <input
                    value={formatCurrencyForInput(form[name])}
                    name={name}
                    onChange={handleCurrencyInput}
                    placeholder="0"
                    type="text"
                    inputMode="numeric"
                    className="w-full bg-white border border-slate-200 focus:border-blue-500 outline-none rounded-md px-2.5 py-1.5 text-xs"
                  />
                </div>
              ))}
            </div>
          </div>
        </div>

        <div className="rounded-xl border border-slate-200 bg-slate-50 p-3">
          <div className="mb-2 flex items-center justify-between">
            <p className="text-[11px] font-bold uppercase tracking-wide text-slate-500">
              Live foyda hisobi
            </p>
            <span className="rounded-full bg-blue-100 px-2 py-0.5 text-[10px] font-semibold text-blue-700">
              real time
            </span>
          </div>
          <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
            <div className="rounded-lg border border-slate-200 bg-white p-2.5">
              <p className="text-[10px] text-slate-400">Mijoz bergan jami pul</p>
              <p className="mt-1 text-sm font-bold text-slate-800">{formatCurrencyValue(customerReceived)} so‘m</p>
            </div>
            <div className="rounded-lg border border-slate-200 bg-white p-2.5">
              <p className="text-[10px] text-slate-400">Barcha xarajatlar (material va ichki)</p>
              <p className="mt-1 text-sm font-bold text-slate-800">{formatCurrencyValue(totalCosts)} so‘m</p>
            </div>
            <div className="rounded-lg border border-slate-200 bg-white p-2.5">
              <p className="text-[10px] text-slate-400">Sof foyda</p>
              <p className={`mt-1 text-sm font-bold ${livePayoff >= 0 ? 'text-emerald-600' : 'text-rose-600'}`}>
                {formatCurrencyValue(livePayoff)} so‘m
              </p>
            </div>
          </div>
        </div>

        <div className="pt-3 border-t border-slate-100 flex flex-wrap items-center justify-between gap-3">
          <div>
            <p className="text-[10px] text-slate-500">
              Sof foyda = mijoz bergan pul − barcha xarajatlar
            </p>
          </div>
          <button
            type="submit"
            disabled={isSavingOrder}
            className="bg-blue-600 hover:bg-blue-700 disabled:opacity-60 text-white font-medium px-5 py-2 rounded-md text-xs"
          >
            {isSavingOrder ? 'Saqlanmoqda...' : 'Saqlash'}
          </button>
        </div>
      </div>
    </form>

    {/* OCR: Ajratilgan ma'lumotlarni ko'rib chiqish modal */}
    {ocrModalOpen && ocrData && (
      <div className="fixed inset-0 z-50 bg-slate-900/40 backdrop-blur-xs flex items-center justify-center p-4">
        <div className="bg-white rounded-lg max-w-lg w-full p-5 shadow-xl border border-slate-200 space-y-4">
          <div className="flex items-center justify-between border-b border-slate-100 pb-3">
            <h3 className="text-sm font-bold text-slate-800 flex items-center gap-2">
              <Image className="w-4 h-4 text-blue-600" />
              AI dan olingan ma'lumotlar
            </h3>
            <button
              onClick={() => setOcrModalOpen(false)}
              className="p-1 rounded hover:bg-slate-100 text-slate-400 hover:text-slate-700 transition-colors"
            >
              <X className="w-4 h-4" />
            </button>
          </div>

          <div className="space-y-3 text-xs">
            <div className="grid grid-cols-2 gap-2">
              <div>
                <p className="text-[10px] text-slate-500">Mijoz ismi</p>
                <p className="font-semibold text-slate-800">{ocrData.client_name || '—'}</p>
              </div>
              <div>
                <p className="text-[10px] text-slate-500">Telefon</p>
                <p className="font-semibold text-slate-800">{ocrData.phone_number || '—'}</p>
              </div>
              <div>
                <p className="text-[10px] text-slate-500">Olingan avans</p>
                <p className="font-semibold text-slate-800">{ocrData.opening_paid ? Number(ocrData.opening_paid).toLocaleString('uz-UZ') : '—'} so'm</p>
              </div>
            </div>

            <div>
              <p className="text-[10px] font-bold text-slate-600 mb-1">Materiallar:</p>
              <div className="space-y-1">
                {ocrData.materials?.length > 0 ? (
                  ocrData.materials.map((m, i) => (
                    <div key={i} className="flex justify-between text-[10px]">
                      <span className="text-slate-600">
                        {m.material_name}{m.format_name ? ` · ${m.format_name}` : ''}
                      </span>
                      <span className="font-bold text-slate-800">
                        {m.count ? Number(m.count).toLocaleString('uz-UZ') : '—'} dona ·
                        {m.price ? Number(m.price).toLocaleString('uz-UZ') : '—'} so'm
                      </span>
                    </div>
                  ))
                ) : (
                  <p className="text-slate-400">Material topilmadi</p>
                )}
              </div>
            </div>

            <div>
              <p className="text-[10px] font-bold text-slate-600 mb-1">Xizmatlar:</p>
              <div className="grid grid-cols-2 gap-1">
                {Object.entries(ocrData.services || {}).map(([key, val]) => (
                  <div key={key} className="flex justify-between text-[10px]">
                    <span className="text-slate-600 capitalize">{key}</span>
                    <span className="font-bold text-slate-800">
                      {val != null ? Number(val).toLocaleString('uz-UZ') : '—'}
                    </span>
                  </div>
                ))}
              </div>
            </div>
          </div>

          <div className="flex gap-2 pt-3 border-t border-slate-100">
            <button
              type="button"
              onClick={applyOcrData}
              disabled={!ocrData}
              className="flex-1 bg-blue-600 hover:bg-blue-700 text-white font-medium py-2 rounded-md text-xs"
            >
              Formaga qo'llash
            </button>
            <button
              type="button"
              onClick={() => setOcrModalOpen(false)}
              className="flex-1 bg-slate-100 hover:bg-slate-200 text-slate-700 font-medium py-2 rounded-md text-xs"
            >
              Bekor qilish
            </button>
          </div>
        </div>
      </div>
    )}

    {/* Yangi Mijoz Modal */}
    {showNewClientModal && (
      <div className="fixed inset-0 z-50 bg-slate-900/40 backdrop-blur-xs flex items-center justify-center p-4">
        <div className="bg-white rounded-lg max-w-md w-full p-5 shadow-xl border border-slate-200 space-y-4">
          <div className="flex items-center justify-between border-b border-slate-100 pb-3">
            <h3 className="text-sm font-bold text-slate-800 flex items-center gap-2">
              <User className="w-4 h-4 text-emerald-600" />
              Yangi mijoz qo'shish
            </h3>
            <button
              onClick={() => setShowNewClientModal(false)}
              className="p-1 rounded hover:bg-slate-100 text-slate-400 hover:text-slate-700 transition-colors"
            >
              <X className="w-4 h-4" />
            </button>
          </div>

          <form onSubmit={handleAddNewClient} className="space-y-3">
            <div>
              <label className="text-[11px] font-bold text-slate-500 uppercase tracking-wide mb-1 block">
                Mijoz ismi *
              </label>
              <input
                required
                value={newClientForm.name}
                onChange={(e) => setNewClientForm({ ...newClientForm, name: e.target.value })}
                placeholder="Ism va familiya"
                className="w-full bg-white border border-slate-200 focus:border-emerald-500 outline-none rounded-md px-3 py-2 text-xs"
              />
            </div>

            <div>
              <label className="text-[11px] font-bold text-slate-500 uppercase tracking-wide mb-1 block">
                Telefon raqami
              </label>
              <input
                value={newClientForm.phone_number}
                onChange={(e) => setNewClientForm({ ...newClientForm, phone_number: e.target.value })}
                placeholder="+998 90 123 45 67"
                className="w-full bg-white border border-slate-200 focus:border-emerald-500 outline-none rounded-md px-3 py-2 text-xs"
              />
            </div>

            <div className="flex gap-2 pt-2">
              <button
                type="button"
                onClick={() => setShowNewClientModal(false)}
                className="flex-1 bg-slate-100 hover:bg-slate-200 text-slate-700 font-medium py-2 rounded-md text-xs"
              >
                Bekor qilish
              </button>
              <button
                type="submit"
                className="flex-1 bg-emerald-600 hover:bg-emerald-700 text-white font-medium py-2 rounded-md text-xs"
              >
                Qo'shish
              </button>
            </div>
          </form>
        </div>
      </div>
    )}
  </>
  )
}

export default OrderForm
