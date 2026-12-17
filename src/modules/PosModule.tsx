import React, { useMemo, useState } from 'react';
import {
  BarChart3,
  CheckCircle2,
  ClipboardList,
  CreditCard,
  DollarSign,
  Edit3,
  FileText,
  Image as ImageIcon,
  Package,
  Plus,
  Printer,
  RotateCcw,
  Search,
  ShoppingBag,
  ShoppingCart,
  Trash2,
  Truck,
  Users,
  Wallet,
  X,
} from 'lucide-react';
import { apiRequest, buildUploadUrl, uploadFile } from '../lib/api';
import { syncCatalogProductToCloud, syncTransactionToCloud } from '../lib/cloudMirror';
import { enqueueOfflineOp, isOfflineNetworkError, makeClientTxId } from '../lib/offlineSync';
import type {
  AccountLedgerEntry,
  BootstrapData,
  CashMovement,
  ClientItem,
  ModulePermissions,
  ProductItem,
  PublicCompany,
  PurchaseLineItem,
  PurchaseRecord,
  QuoteRecord,
  SaleLineItem,
  SaleRecord,
  SupplierItem,
  UserRole,
} from '../types/erp';

interface PosModuleProps {
  company: PublicCompany;
  username: string;
  role: UserRole;
  modulos?: ModulePermissions;
  inventario: ProductItem[];
  clientes: ClientItem[];
  proveedores: SupplierItem[];
  ventas: SaleRecord[];
  caja: CashMovement[];
  cotizaciones: QuoteRecord[];
  compras: PurchaseRecord[];
  cuentasClientes: AccountLedgerEntry[];
  onLocalBootstrapUpdate?: (updater: (prev: BootstrapData) => BootstrapData) => void;
  notify: (title: string, msg: string) => void;
}

type PosTab =
  | 'ventas'
  | 'catalogo'
  | 'clientes'
  | 'proveedores'
  | 'caja'
  | 'consultas'
  | 'cotizaciones'
  | 'compras'
  | 'estadisticas';

function getTodayPrefix(): string {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

function getMonthPrefix(): string {
  return getTodayPrefix().slice(0, 7);
}

function getYearPrefix(): string {
  return getTodayPrefix().slice(0, 4);
}

function parseHourFromFecha(fechaStr: string): number {
  const match = fechaStr.match(/(\d{1,2}):(\d{2})\s*(AM|PM)?/i);
  if (!match) return 12;
  let hour = Number(match[1]);
  const ampm = (match[3] || '').toUpperCase();
  if (ampm === 'PM' && hour < 12) hour += 12;
  if (ampm === 'AM' && hour === 12) hour = 0;
  return Math.max(0, Math.min(23, hour));
}

export const PosModule: React.FC<PosModuleProps> = ({
  company,
  username,
  role,
  modulos,
  inventario,
  clientes,
  proveedores,
  ventas,
  caja,
  cotizaciones,
  compras,
  cuentasClientes,
  onLocalBootstrapUpdate,
  notify,
}) => {
  const isAdmin = role === 'admin' || role === 'creador';
  const canSell = isAdmin || modulos?.ventas !== false;
  const canInvPur = isAdmin || Boolean(modulos?.inventario_compras);
  const [activeTab, setActiveTab] = useState<PosTab>(() => (canSell ? 'ventas' : 'catalogo'));

  // ==========================================
  // 1. VENTAS RÁPIDAS STATE
  // ==========================================
  const [saleSearch, setSaleSearch] = useState('');
  const [saleQtyInput, setSaleQtyInput] = useState<number>(1);
  const [cart, setCart] = useState<SaleLineItem[]>([]);
  const [saleClient, setSaleClient] = useState('Mostrador');
  const [salePayment, setSalePayment] = useState('Efectivo');
  const [saleRef, setSaleRef] = useState('');
  const [saleOrigin, setSaleOrigin] = useState<'Local' | 'Linea'>('Local');
  const [saleExtraCharges, setSaleExtraCharges] = useState<Array<{ concepto: string; monto: number }>>([]);
  const [extraConcept, setExtraConcept] = useState('');
  const [extraAmount, setExtraAmount] = useState('');
  const [saleComment, setSaleComment] = useState('');
  const [quickItemOpen, setQuickItemOpen] = useState(false);
  const [quickDesc, setQuickDesc] = useState('');
  const [quickPrice, setQuickPrice] = useState('');
  const [quickQty, setQuickQty] = useState('1');
  const [galleryPhotos, setGalleryPhotos] = useState<{ title: string; photos: string[] } | null>(null);
  const [printedSale, setPrintedSale] = useState<SaleRecord | null>(null);
  const [submittingSale, setSubmittingSale] = useState(false);

  // ==========================================
  // 2. CATÁLOGO BASE STATE
  // ==========================================
  const [catSearch, setCatSearch] = useState('');
  const [catFormOpen, setCatFormOpen] = useState(false);
  const [pCode, setPCode] = useState('');
  const [pAltCodes, setPAltCodes] = useState<string[]>([]);
  const [pNewAltCode, setPNewAltCode] = useState('');
  const [pPhotos, setPPhotos] = useState<string[]>([]);
  const [pDesc, setPDesc] = useState('');
  const [pSpecs, setPSpecs] = useState('');
  const [pDept, setPDept] = useState('General');
  const [pCategory, setPCategory] = useState('General');
  const [pUnit, setPUnit] = useState('PZA');
  const [pTrackStock, setPTrackStock] = useState(true);
  const [pStock, setPStock] = useState('0');
  const [pTaxPct, setPTaxPct] = useState('16');
  const [pCostNet, setPCostNet] = useState('0');
  const [pSupCosts, setPSupCosts] = useState<Array<{ prov: string; costo_sin_impuesto: number; costo_con_impuesto: number }>>([]);
  const [pSupName, setPSupName] = useState('');
  const [pSupCostNoTax, setPSupCostNoTax] = useState('');
  const [pUtils, setPUtils] = useState<[string, string, string, string]>(['30', '25', '20', '15']);
  const [pPricesNoTax, setPPricesNoTax] = useState<[string, string, string, string]>(['0', '0', '0', '0']);
  const [pPricesWithTax, setPPricesWithTax] = useState<[string, string, string, string]>(['0', '0', '0', '0']);
  const [uploadingPhoto, setUploadingPhoto] = useState(false);

  // ==========================================
  // 3. CLIENTES STATE
  // ==========================================
  const [cliSearch, setCliSearch] = useState('');
  const [cliFormOpen, setCliFormOpen] = useState(false);
  const [cClave, setCClave] = useState('');
  const [cNombre, setCNombre] = useState('');
  const [cAlias, setCAlias] = useState('');
  const [cPriceNum, setCPriceNum] = useState('1');
  const [cPhones, setCPhones] = useState<string[]>(['']);
  const [cEmails, setCEmails] = useState<string[]>(['']);
  const [cAddress, setCAddress] = useState('');
  const [cCreditLimit, setCCreditLimit] = useState('0');
  const [cCreditDays, setCCreditDays] = useState('15');
  const [ledgerClient, setLedgerClient] = useState<ClientItem | null>(null);
  const [abonoMonto, setAbonoMonto] = useState('');
  const [abonoMetodo, setAbonoMetodo] = useState('Efectivo');
  const [abonoRef, setAbonoRef] = useState('');

  // ==========================================
  // 4. PROVEEDORES STATE
  // ==========================================
  const [supFormOpen, setSupFormOpen] = useState(false);
  const [sNombre, setSNombre] = useState('');
  const [sAlias, setSAlias] = useState('');
  const [sLogo, setSLogo] = useState('');
  const [sPhones, setSPhones] = useState<string[]>(['']);
  const [sEmails, setSEmails] = useState<string[]>(['']);
  const [sAddress, setSAddress] = useState('');
  const [sComment, setSComment] = useState('');

  // ==========================================
  // 5. CAJA STATE
  // ==========================================
  const [cashType, setCashType] = useState<'Entrada' | 'Salida'>('Entrada');
  const [cashAmount, setCashAmount] = useState('');
  const [cashConcept, setCashConcept] = useState('');
  const [cashMethod, setCashMethod] = useState('Efectivo');
  const [cashFilterType, setCashFilterType] = useState('Todos');
  const [cashFilterMethod, setCashFilterMethod] = useState('Todos');
  const [cashFilterDate, setCashFilterDate] = useState('');
  const [corteModalOpen, setCorteModalOpen] = useState(false);

  // ==========================================
  // 6. CONSULTAS & DEVOLUCIONES STATE
  // ==========================================
  const [consPeriod, setConsPeriod] = useState<'hoy' | 'mes' | 'anio' | 'todo'>('hoy');
  const [consSubView, setConsSubView] = useState<'ventas' | 'cotizaciones' | 'compras'>('ventas');
  const [consSearch, setConsSearch] = useState('');
  const [detailSale, setDetailSale] = useState<SaleRecord | null>(null);
  const [returnQuantities, setReturnQuantities] = useState<Record<string, number>>({});
  const [detailPurchase, setDetailPurchase] = useState<PurchaseRecord | null>(null);

  // ==========================================
  // 7. COTIZACIONES STATE
  // ==========================================
  const [quoteClient, setQuoteClient] = useState('Público General');
  const [quoteValidity, setQuoteValidity] = useState('');
  const [quoteSearch, setQuoteSearch] = useState('');
  const [quoteItems, setQuoteItems] = useState<Array<{ descripcion: string; cantidad: number; precio_venta: number }>>([]);
  const [quickQuoteOpen, setQuickQuoteOpen] = useState(false);
  const [qqDesc, setQqDesc] = useState('');
  const [qqQty, setQqQty] = useState('1');
  const [qqBasePrice, setQqBasePrice] = useState('');
  const [qqTaxes, setQqTaxes] = useState<Array<{ nombre: string; pct: number }>>([{ nombre: 'IVA', pct: 16 }]);
  const [printedQuote, setPrintedQuote] = useState<QuoteRecord | null>(null);

  // ==========================================
  // 8. COMPRAS STATE
  // ==========================================
  const [purSupplier, setPurSupplier] = useState('');
  const [purFolio, setPurFolio] = useState('');
  const [purInvoiceDate, setPurInvoiceDate] = useState(getTodayPrefix());
  const [purDeliveryDate, setPurDeliveryDate] = useState(getTodayPrefix());
  const [purStatus, setPurStatus] = useState<'Pendiente' | 'Pagada'>('Pagada');
  const [purPayMethod, setPurPayMethod] = useState('Efectivo');
  const [purSearch, setPurSearch] = useState('');
  const [purItems, setPurItems] = useState<PurchaseLineItem[]>([]);
  const [purExtraTaxes, setPurExtraTaxes] = useState<Array<{ concepto: string; monto: number }>>([]);
  const [purTaxConcept, setPurTaxConcept] = useState('IVA');
  const [purTaxAmount, setPurTaxAmount] = useState('');
  const [purNewCode, setPurNewCode] = useState('');
  const [purNewDesc, setPurNewDesc] = useState('');
  const [purNewQty, setPurNewQty] = useState('1');
  const [purNewCost, setPurNewCost] = useState('');

  // ==========================================
  // 9. ESTADÍSTICAS STATE
  // ==========================================
  const [statMode, setStatMode] = useState<'Local' | 'Linea' | 'Compras'>('Local');

  const selectedClientObj = useMemo(
    () => clientes.find((c) => c.nombre === saleClient) || null,
    [clientes, saleClient]
  );

  const getPriceForClient = (prod: ProductItem): number => {
    const tier = selectedClientObj?.num_precio || 1;
    const val = prod.precios_con_impuesto?.[tier - 1] ?? prod.precio_1 ?? 0;
    return Number(val || 0);
  };

  // Update cart prices if client tier changes
  const handleSelectSaleClient = (clientName: string) => {
    setSaleClient(clientName);
    const cli = clientes.find((c) => c.nombre === clientName);
    const tier = cli?.num_precio || 1;
    setCart((prev) =>
      prev.map((line) => {
        const prod = inventario.find((p) => p.codigo === line.codigo);
        if (!prod) return line;
        const nextPrice = Number(prod.precios_con_impuesto?.[tier - 1] ?? prod.precio_1 ?? line.precio_venta);
        return { ...line, precio_venta: nextPrice };
      })
    );
  };

  const addProductToCart = (prod: ProductItem, qty = saleQtyInput) => {
    const q = Math.max(0.01, Number(qty || 1));
    const unitPrice = getPriceForClient(prod);
    setCart((prev) => {
      const idx = prev.findIndex((i) => i.codigo === prod.codigo);
      if (idx >= 0) {
        const copy = [...prev];
        copy[idx] = { ...copy[idx], cantidad: Number((copy[idx].cantidad + q).toFixed(3)) };
        return copy;
      }
      return [
        ...prev,
        {
          codigo: prod.codigo,
          descripcion: prod.descripcion,
          cantidad: q,
          precio_venta: unitPrice,
          precio_compra: prod.costo_neto || 0,
          fotos: prod.fotos || [],
        },
      ];
    });
  };

  const handleSaleSearchKeyDown = (e: React.KeyboardEvent) => {
    if (e.key !== 'Enter' || !saleSearch.trim()) return;
    e.preventDefault();
    const term = saleSearch.trim().toLowerCase();
    const exact = inventario.find(
      (p) =>
        p.codigo.toLowerCase() === term ||
        (p.codigos || []).some((c) => c.toLowerCase() === term)
    );
    const candidate =
      exact || inventario.find((p) => p.descripcion.toLowerCase().includes(term));
    if (candidate) {
      addProductToCart(candidate, saleQtyInput);
      setSaleSearch('');
      setSaleQtyInput(1);
    } else {
      notify('No encontrado', 'No existe un artículo con ese código o descripción.');
    }
  };

  const cartSubtotal = cart.reduce((s, l) => s + l.cantidad * l.precio_venta, 0);
  const extraChargesSum = saleExtraCharges.reduce((s, g) => s + Number(g.monto || 0), 0);
  const saleGrandTotal = Number((cartSubtotal + extraChargesSum).toFixed(2));

  const submitSale = async () => {
    if (cart.length === 0) {
      notify('Carrito vacío', 'Agrega al menos un producto para cobrar.');
      return;
    }
    if (salePayment === 'Crédito' && saleClient === 'Mostrador') {
      notify('Cliente requerido', 'Selecciona un cliente registrado para ventas a crédito.');
      return;
    }
    setSubmittingSale(true);
    const clientTxId = makeClientTxId('sale');
    const salePayload = {
      clientTxId,
      cliente: saleClient,
      metodo_pago: salePayment,
      referencia: saleRef,
      origen: saleOrigin,
      gastos_adicionales: saleExtraCharges,
      comentario: saleComment,
      productos: cart,
      total: saleGrandTotal,
    };

    const applyOfflineSale = () => {
      const nowD = new Date();
      const fechaStr = `${getTodayPrefix()} ${nowD.toLocaleTimeString('es-MX', {
        hour: '2-digit',
        minute: '2-digit',
      })} (Offline)`;
      const nextId = Math.max(100000, ...ventas.map((v) => Number(v.id || 0))) + 1;
      const offlineSale: SaleRecord = {
        id: nextId,
        fecha_registro: fechaStr,
        cliente: saleClient,
        metodo_pago: salePayment,
        referencia: saleRef,
        origen: saleOrigin,
        gastos_adicionales: saleExtraCharges,
        comentario: saleComment,
        productos: cart,
        total: saleGrandTotal,
        registrado_por: username,
      };
      enqueueOfflineOp({
        clientTxId,
        companyId: company.id,
        kind: 'sale',
        endpoint: '/api/pos/sales',
        method: 'POST',
        payload: salePayload,
        summary: `Venta Offline #${nextId} (${saleClient})`,
        cliente: saleClient,
        metodoPago: salePayment,
        total: saleGrandTotal,
        registradoPor: username,
        createdAtIso: nowD.toISOString(),
      });
      onLocalBootstrapUpdate?.((prev) => {
        const nextInv = prev.inventario.map((prod) => {
          if (prod.control_inventario === false) return prod;
          const soldQty = cart
            .filter((item) => item.codigo === prod.codigo)
            .reduce((s, item) => s + Number(item.cantidad || 0), 0);
          return soldQty > 0
            ? { ...prod, stock: Math.max(0, Number(prod.stock || 0) - soldQty) }
            : prod;
        });
        const nextCaja =
          salePayment === 'Crédito'
            ? prev.caja
            : [
                ...prev.caja,
                {
                  id: `${clientTxId}_caja`,
                  fecha_hora: fechaStr,
                  tipo: 'Entrada' as const,
                  monto: saleGrandTotal,
                  concepto: `Venta Offline #${nextId} (${saleClient})`,
                  metodo_pago: salePayment,
                  usuario: username,
                },
              ];
        const nextLedger =
          salePayment === 'Crédito'
            ? [
                ...prev.cuentasClientes,
                {
                  id: `${clientTxId}_cargo`,
                  fecha_hora: fechaStr,
                  cliente: saleClient,
                  tipo: 'Cargo' as const,
                  monto: saleGrandTotal,
                  concepto: `Venta Offline #${nextId}`,
                  usuario: username,
                },
              ]
            : prev.cuentasClientes;
        return {
          ...prev,
          inventario: nextInv,
          ventas: [...prev.ventas, offlineSale],
          caja: nextCaja,
          cuentasClientes: nextLedger,
        };
      });
      setCart([]);
      setSaleExtraCharges([]);
      setSaleRef('');
      setSaleComment('');
      setPrintedSale(offlineSale);
      notify(
        'Venta Guardada Offline',
        `Ticket #${nextId} por $${saleGrandTotal.toFixed(2)} guardado localmente. Se sincronizará al volver el internet.`
      );
    };

    if (!navigator.onLine) {
      applyOfflineSale();
      setSubmittingSale(false);
      return;
    }

    try {
      const created = await apiRequest<SaleRecord>('/api/pos/sales', {
        method: 'POST',
        body: JSON.stringify(salePayload),
      });
      void syncTransactionToCloud({
        companyId: company.id,
        clientTxId,
        kind: 'sale',
        folio: String(created.id),
        cliente: created.cliente,
        metodoPago: created.metodo_pago,
        total: created.total,
        concepto: `Venta #${created.id}`,
        registradoPor: username,
        status: 'synced',
      });
      setCart([]);
      setSaleExtraCharges([]);
      setSaleRef('');
      setSaleComment('');
      setPrintedSale(created);
      notify('Venta Registrada', `Ticket #${created.id} por $${created.total.toFixed(2)}`);
    } catch (err) {
      if (isOfflineNetworkError(err)) {
        applyOfflineSale();
      } else {
        notify('Error al cobrar', (err as Error).message);
      }
    } finally {
      setSubmittingSale(false);
    }
  };

  // ==========================================
  // CATÁLOGO PRICE MATH HELPERS
  // ==========================================
  const recalcFromUtil = (tierIdx: number, utilStr: string, costStr = pCostNet, taxStr = pTaxPct) => {
    const cost = Number(costStr || 0);
    const tax = Number(taxStr || 0);
    const util = Number(utilStr || 0);
    const noTax = cost * (1 + util / 100);
    const withTax = noTax * (1 + tax / 100);

    const nextU = [...pUtils] as [string, string, string, string];
    const nextN = [...pPricesNoTax] as [string, string, string, string];
    const nextW = [...pPricesWithTax] as [string, string, string, string];
    nextU[tierIdx] = utilStr;
    nextN[tierIdx] = noTax.toFixed(2);
    nextW[tierIdx] = withTax.toFixed(2);
    setPUtils(nextU);
    setPPricesNoTax(nextN);
    setPPricesWithTax(nextW);
  };

  const recalcFromNoTax = (tierIdx: number, noTaxStr: string) => {
    const cost = Number(pCostNet || 0);
    const tax = Number(pTaxPct || 0);
    const noTax = Number(noTaxStr || 0);
    const util = cost > 0 ? ((noTax - cost) / cost) * 100 : 0;
    const withTax = noTax * (1 + tax / 100);

    const nextU = [...pUtils] as [string, string, string, string];
    const nextN = [...pPricesNoTax] as [string, string, string, string];
    const nextW = [...pPricesWithTax] as [string, string, string, string];
    nextN[tierIdx] = noTaxStr;
    nextU[tierIdx] = util.toFixed(1);
    nextW[tierIdx] = withTax.toFixed(2);
    setPUtils(nextU);
    setPPricesNoTax(nextN);
    setPPricesWithTax(nextW);
  };

  const recalcFromWithTax = (tierIdx: number, withTaxStr: string) => {
    const cost = Number(pCostNet || 0);
    const tax = Number(pTaxPct || 0);
    const withTax = Number(withTaxStr || 0);
    const noTax = tax > -100 ? withTax / (1 + tax / 100) : withTax;
    const util = cost > 0 ? ((noTax - cost) / cost) * 100 : 0;

    const nextU = [...pUtils] as [string, string, string, string];
    const nextN = [...pPricesNoTax] as [string, string, string, string];
    const nextW = [...pPricesWithTax] as [string, string, string, string];
    nextW[tierIdx] = withTaxStr;
    nextN[tierIdx] = noTax.toFixed(2);
    nextU[tierIdx] = util.toFixed(1);
    setPUtils(nextU);
    setPPricesNoTax(nextN);
    setPPricesWithTax(nextW);
  };

  const applyTaxOrCostAll = (newCost: string, newTax: string) => {
    setPCostNet(newCost);
    setPTaxPct(newTax);
    const cost = Number(newCost || 0);
    const tax = Number(newTax || 0);
    const nextN = [...pPricesNoTax] as [string, string, string, string];
    const nextW = [...pPricesWithTax] as [string, string, string, string];
    for (let i = 0; i < 4; i++) {
      const util = Number(pUtils[i] || 0);
      const noTax = cost * (1 + util / 100);
      nextN[i] = noTax.toFixed(2);
      nextW[i] = (noTax * (1 + tax / 100)).toFixed(2);
    }
    setPPricesNoTax(nextN);
    setPPricesWithTax(nextW);
  };

  const openNewProduct = () => {
    setPCode('');
    setPAltCodes([]);
    setPPhotos([]);
    setPDesc('');
    setPSpecs('');
    setPDept('General');
    setPCategory('General');
    setPUnit('PZA');
    setPTrackStock(true);
    setPStock('0');
    setPTaxPct('16');
    setPCostNet('0');
    setPSupCosts([]);
    setPUtils(['30', '25', '20', '15']);
    setPPricesNoTax(['0', '0', '0', '0']);
    setPPricesWithTax(['0', '0', '0', '0']);
    setCatFormOpen(true);
  };

  const openEditProduct = (p: ProductItem) => {
    setPCode(p.codigo);
    setPAltCodes(p.codigos || []);
    setPPhotos(p.fotos || []);
    setPDesc(p.descripcion);
    setPSpecs(p.caracteristicas || '');
    setPDept(p.departamento || 'General');
    setPCategory(p.categoria || 'General');
    setPUnit(p.unidad || 'PZA');
    setPTrackStock(p.control_inventario !== false);
    setPStock(String(p.stock || 0));
    setPTaxPct(String(p.impuestos ?? 16));
    setPCostNet(String(p.costo_neto || 0));
    setPSupCosts(p.proveedores_costos || []);
    setPUtils([
      String(p.utilidades?.[0] ?? 30),
      String(p.utilidades?.[1] ?? 25),
      String(p.utilidades?.[2] ?? 20),
      String(p.utilidades?.[3] ?? 15),
    ]);
    setPPricesNoTax([
      String(p.precios?.[0] ?? 0),
      String(p.precios?.[1] ?? 0),
      String(p.precios?.[2] ?? 0),
      String(p.precios?.[3] ?? 0),
    ]);
    setPPricesWithTax([
      String(p.precios_con_impuesto?.[0] ?? p.precio_1 ?? 0),
      String(p.precios_con_impuesto?.[1] ?? 0),
      String(p.precios_con_impuesto?.[2] ?? 0),
      String(p.precios_con_impuesto?.[3] ?? 0),
    ]);
    setCatFormOpen(true);
  };

  const handleUploadProductPhoto = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file || pPhotos.length >= 5) return;
    setUploadingPhoto(true);
    try {
      const uploaded = await uploadFile(file);
      setPPhotos((prev) => [...prev, uploaded.filename]);
    } catch (err) {
      notify('Error al subir imagen', (err as Error).message);
    } finally {
      setUploadingPhoto(false);
    }
  };

  const saveProduct = async (e: React.FormEvent) => {
    e.preventDefault();
    const productPayload: ProductItem = {
      codigo: pCode.trim(),
      codigos: Array.from(new Set([pCode.trim(), ...pAltCodes])).filter(Boolean),
      fotos: pPhotos,
      descripcion: pDesc.trim(),
      caracteristicas: pSpecs.trim(),
      departamento: pDept.trim() || 'General',
      categoria: pCategory.trim() || 'General',
      unidad: pUnit,
      control_inventario: pTrackStock,
      impuestos: Number(pTaxPct || 0),
      proveedores_costos: pSupCosts,
      costo_neto: Number(pCostNet || 0),
      precios: pPricesNoTax.map(Number),
      precios_con_impuesto: pPricesWithTax.map(Number),
      utilidades: pUtils.map(Number),
      precio_1: Number(pPricesWithTax[0] || 0),
      stock: Number(pStock || 0),
    };
    try {
      await apiRequest('/api/pos/products', {
        method: 'POST',
        body: JSON.stringify(productPayload),
      });
      void syncCatalogProductToCloud(company.id, productPayload);
      setCatFormOpen(false);
      notify('Catálogo Actualizado', 'El artículo fue guardado correctamente.');
    } catch (err) {
      notify('Error', (err as Error).message);
    }
  };

  const deleteProduct = async (codigo: string) => {
    try {
      await apiRequest(`/api/pos/products/${encodeURIComponent(codigo)}`, { method: 'DELETE' });
      notify('Eliminado', `Artículo ${codigo} eliminado.`);
    } catch (err) {
      notify('Error', (err as Error).message);
    }
  };

  // ==========================================
  // CLIENTES HELPERS
  // ==========================================
  const getClientDebt = (clientName: string): number => {
    return cuentasClientes
      .filter((c) => c.cliente === clientName)
      .reduce((acc, c) => (c.tipo === 'Cargo' ? acc + c.monto : acc - c.monto), 0);
  };

  const saveClient = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      await apiRequest('/api/pos/clients', {
        method: 'POST',
        body: JSON.stringify({
          clave: cClave.trim(),
          nombre: cNombre.trim(),
          alias: cAlias.trim(),
          num_precio: Number(cPriceNum || 1),
          telefonos: cPhones.map((x) => x.trim()).filter(Boolean),
          correos: cEmails.map((x) => x.trim()).filter(Boolean),
          domicilios: cAddress.trim() ? [{ tipo: 'Principal', direccion: cAddress.trim() }] : [],
          limite_credito: Number(cCreditLimit || 0),
          dias_credito: Number(cCreditDays || 0),
        }),
      });
      setCliFormOpen(false);
      notify('Cliente Guardado', `${cNombre} actualizado.`);
    } catch (err) {
      notify('Error', (err as Error).message);
    }
  };

  const registerClientAbono = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!ledgerClient) return;
    const montoNum = Number(abonoMonto);
    const clientTxId = makeClientTxId('pay');
    const payload = {
      clientTxId,
      cliente: ledgerClient.nombre,
      monto: montoNum,
      metodo: abonoMetodo,
      referencia: abonoRef,
    };

    const applyOfflineAbono = () => {
      const nowD = new Date();
      const fechaStr = `${getTodayPrefix()} ${nowD.toLocaleTimeString('es-MX', {
        hour: '2-digit',
        minute: '2-digit',
      })} (Offline)`;
      enqueueOfflineOp({
        clientTxId,
        companyId: company.id,
        kind: 'payment',
        endpoint: `/api/pos/clients/${encodeURIComponent(ledgerClient.clave)}/payment`,
        method: 'POST',
        payload,
        summary: `Abono Offline (${ledgerClient.nombre})`,
        cliente: ledgerClient.nombre,
        metodoPago: abonoMetodo,
        total: montoNum,
        registradoPor: username,
        createdAtIso: nowD.toISOString(),
      });
      onLocalBootstrapUpdate?.((prev) => ({
        ...prev,
        cuentasClientes: [
          ...prev.cuentasClientes,
          {
            id: `${clientTxId}_abono`,
            fecha_hora: fechaStr,
            cliente: ledgerClient.nombre,
            tipo: 'Abono',
            monto: montoNum,
            concepto: `Abono ${abonoMetodo} (Offline)`,
            metodo: abonoMetodo,
            referencia: abonoRef,
            usuario: username,
          },
        ],
        caja: [
          ...prev.caja,
          {
            id: `${clientTxId}_caja`,
            fecha_hora: fechaStr,
            tipo: 'Entrada',
            monto: montoNum,
            concepto: `Abono de ${ledgerClient.nombre} (Offline)`,
            metodo_pago: abonoMetodo,
            usuario: username,
          },
        ],
      }));
      setAbonoMonto('');
      setAbonoRef('');
      notify('Abono Guardado Offline', 'Se sincronizará en cuanto regrese la conexión.');
    };

    if (!navigator.onLine) {
      applyOfflineAbono();
      return;
    }

    try {
      await apiRequest(`/api/pos/clients/${encodeURIComponent(ledgerClient.clave)}/payment`, {
        method: 'POST',
        body: JSON.stringify(payload),
      });
      void syncTransactionToCloud({
        companyId: company.id,
        clientTxId,
        kind: 'payment',
        cliente: ledgerClient.nombre,
        metodoPago: abonoMetodo,
        total: montoNum,
        concepto: `Abono de ${ledgerClient.nombre}`,
        registradoPor: username,
        status: 'synced',
      });
      setAbonoMonto('');
      setAbonoRef('');
      notify('Abono Aplicado', 'Saldo de cliente actualizado y registrado en caja.');
    } catch (err) {
      if (isOfflineNetworkError(err)) {
        applyOfflineAbono();
      } else {
        notify('Error', (err as Error).message);
      }
    }
  };

  // ==========================================
  // CAJA HELPERS
  // ==========================================
  const cashEffectivoBalance = useMemo(() => {
    return caja
      .filter((m) => m.metodo_pago === 'Efectivo' && m.tipo !== 'Corte')
      .reduce((acc, m) => (m.tipo === 'Entrada' ? acc + m.monto : acc - m.monto), 0);
  }, [caja]);

  const filteredCaja = useMemo(() => {
    return [...caja].reverse().filter((m) => {
      if (cashFilterType !== 'Todos' && m.tipo !== cashFilterType) return false;
      if (cashFilterMethod !== 'Todos' && m.metodo_pago !== cashFilterMethod) return false;
      if (cashFilterDate && !m.fecha_hora.startsWith(cashFilterDate)) return false;
      return true;
    });
  }, [caja, cashFilterType, cashFilterMethod, cashFilterDate]);

  const corteSummary = useMemo(() => {
    const today = getTodayPrefix();
    const todayMovs = caja.filter((m) => m.fecha_hora.startsWith(today));
    const sumBy = (method: string, tipo: 'Entrada' | 'Salida') =>
      todayMovs
        .filter((m) => m.metodo_pago === method && m.tipo === tipo)
        .reduce((s, m) => s + m.monto, 0);
    return {
      efectivoIn: sumBy('Efectivo', 'Entrada'),
      efectivoOut: sumBy('Efectivo', 'Salida'),
      tarjeta: sumBy('Tarjeta', 'Entrada'),
      transferencia: sumBy('Transferencia', 'Entrada'),
      cheque: sumBy('Cheque', 'Entrada'),
      otros: sumBy('Otro', 'Entrada'),
    };
  }, [caja]);

  // ==========================================
  // CONSULTAS & DEVOLUCIONES HELPERS
  // ==========================================
  const matchesPeriod = (fecha: string) => {
    if (consPeriod === 'todo') return true;
    if (consPeriod === 'hoy') return fecha.startsWith(getTodayPrefix());
    if (consPeriod === 'mes') return fecha.startsWith(getMonthPrefix());
    return fecha.startsWith(getYearPrefix());
  };

  const openSaleDetail = (s: SaleRecord) => {
    const init: Record<string, number> = {};
    s.productos.forEach((p) => {
      init[p.codigo] = 0;
    });
    setReturnQuantities(init);
    setDetailSale(s);
  };

  const submitReturn = async () => {
    if (!detailSale) return;
    const items = Object.entries(returnQuantities)
      .filter(([, q]) => q > 0)
      .map(([codigo, cantidad]) => ({ codigo, cantidad }));
    if (items.length === 0) {
      notify('Selecciona cantidades', 'Indica cuántas unidades deseas devolver.');
      return;
    }
    try {
      const res = await apiRequest<{ folio: number; reembolso: number }>(
        `/api/pos/sales/${detailSale.id}/return`,
        {
          method: 'POST',
          body: JSON.stringify({ items }),
        }
      );
      setDetailSale(null);
      notify('Devolución Procesada', `Folio #${res.folio} — Reembolso $${res.reembolso.toFixed(2)}`);
    } catch (err) {
      notify('Error en devolución', (err as Error).message);
    }
  };

  const convertQuoteToSale = async (q: QuoteRecord) => {
    const mapped: SaleLineItem[] = q.productos.map((item, idx) => {
      const matched = inventario.find((p) => p.descripcion === item.descripcion);
      return {
        codigo: matched?.codigo || `COT-${q.id}-${idx}`,
        descripcion: item.descripcion,
        cantidad: item.cantidad,
        precio_venta: item.precio_venta,
        precio_compra: matched?.costo_neto || 0,
        fotos: matched?.fotos || [],
      };
    });
    setCart(mapped);
    setSaleClient(q.cliente === 'Público General' ? 'Mostrador' : q.cliente);
    await apiRequest(`/api/pos/quotes/${q.id}`, {
      method: 'PATCH',
      body: JSON.stringify({ estado: 'Vendida' }),
    });
    setActiveTab('ventas');
    notify('Cotización Cargada', `Cotización #${q.id} lista para cobro en Ventas.`);
  };

  // ==========================================
  // ESTADÍSTICAS SVG COMPUTATION
  // ==========================================
  const analyticsData = useMemo(() => {
    const today = getTodayPrefix();
    const month = getMonthPrefix();
    const year = getYearPrefix();

    const records =
      statMode === 'Compras'
        ? compras.map((c) => ({
            fecha: c.fecha_registro,
            total: c.total,
            metodo: c.metodo_pago || 'Efectivo',
            costo: c.total,
            items: c.productos.map((p) => ({ name: p.descripcion, qty: p.cantidad })),
          }))
        : ventas
            .filter((v) => !v.devuelta_totalmente && v.origen === statMode)
            .map((v) => ({
              fecha: v.fecha_registro,
              total: v.total,
              metodo: v.metodo_pago || 'Efectivo',
              costo: v.productos.reduce((s, p) => s + p.cantidad * (p.precio_compra || 0), 0),
              items: v.productos.map((p) => ({ name: p.descripcion, qty: p.cantidad })),
            }));

    const sumHoy = records.filter((r) => r.fecha.startsWith(today)).reduce((s, r) => s + r.total, 0);
    const sumMes = records.filter((r) => r.fecha.startsWith(month)).reduce((s, r) => s + r.total, 0);
    const sumAnio = records.filter((r) => r.fecha.startsWith(year)).reduce((s, r) => s + r.total, 0);
    const txCount = records.filter((r) => r.fecha.startsWith(month)).length;
    const avgTicket = txCount > 0 ? sumMes / txCount : 0;
    const profitMes = records
      .filter((r) => r.fecha.startsWith(month))
      .reduce((s, r) => s + (r.total - r.costo), 0);

    const productFreq: Record<string, number> = {};
    records
      .filter((r) => r.fecha.startsWith(month))
      .forEach((r) =>
        r.items.forEach((i) => {
          productFreq[i.name] = (productFreq[i.name] || 0) + i.qty;
        })
      );
    const topProduct = Object.entries(productFreq).sort((a, b) => b[1] - a[1])[0]?.[0] || 'N/A';

    // Last 3 active days hourly cumulative series (8..22h)
    const activeDates = Array.from(new Set(records.map((r) => r.fecha.slice(0, 10))))
      .sort()
      .slice(-3);
    const hours = Array.from({ length: 15 }, (_, idx) => idx + 8);
    const daySeries = activeDates.map((dateStr) => {
      const dayRecords = records.filter((r) => r.fecha.startsWith(dateStr));
      let running = 0;
      const points = hours.map((h) => {
        const hourSum = dayRecords
          .filter((r) => parseHourFromFecha(r.fecha) === h)
          .reduce((s, r) => s + r.total, 0);
        running += hourSum;
        return running;
      });
      return { date: dateStr, points };
    });

    const maxSeriesVal = Math.max(
      100,
      ...daySeries.flatMap((d) => d.points)
    );

    const methodMap: Record<string, number> = {};
    records.filter((r) => r.fecha.startsWith(month)).forEach((r) => {
      methodMap[r.metodo] = (methodMap[r.metodo] || 0) + r.total;
    });
    const methodList = Object.entries(methodMap).sort((a, b) => b[1] - a[1]);

    return {
      sumHoy,
      sumMes,
      sumAnio,
      txCount,
      avgTicket,
      profitMes,
      topProduct,
      hours,
      daySeries,
      maxSeriesVal,
      methodList,
    };
  }, [statMode, ventas, compras]);

  const allTabDefs: Array<{ key: PosTab; label: string; icon: React.FC<{ className?: string }>; allowed: boolean }> = [
    { key: 'ventas', label: 'Ventas', icon: ShoppingCart, allowed: canSell },
    { key: 'catalogo', label: 'Catálogo', icon: Package, allowed: canInvPur },
    { key: 'clientes', label: 'Clientes', icon: Users, allowed: canSell },
    { key: 'proveedores', label: 'Proveedores', icon: Truck, allowed: canInvPur },
    { key: 'caja', label: 'Caja', icon: Wallet, allowed: canSell },
    { key: 'consultas', label: 'Consultas', icon: ClipboardList, allowed: canSell || canInvPur },
    { key: 'cotizaciones', label: 'Cotizaciones', icon: FileText, allowed: canSell },
    { key: 'compras', label: 'Compras', icon: ShoppingBag, allowed: canInvPur },
    { key: 'estadisticas', label: 'Estadísticas', icon: BarChart3, allowed: isAdmin || canSell || canInvPur },
  ];
  const tabDefs = allTabDefs.filter((t) => t.allowed);

  const filteredCatalog = useMemo(() => {
    const q = catSearch.trim().toLowerCase();
    if (!q) return inventario;
    return inventario.filter(
      (p) =>
        p.codigo.toLowerCase().includes(q) ||
        p.descripcion.toLowerCase().includes(q) ||
        p.categoria.toLowerCase().includes(q)
    );
  }, [inventario, catSearch]);

  const filteredSaleCatalog = useMemo(() => {
    const q = saleSearch.trim().toLowerCase();
    if (!q) return inventario.slice(0, 24);
    return inventario
      .filter(
        (p) =>
          p.codigo.toLowerCase().includes(q) ||
          p.descripcion.toLowerCase().includes(q) ||
          (p.codigos || []).some((c) => c.toLowerCase().includes(q))
      )
      .slice(0, 24);
  }, [inventario, saleSearch]);

  return (
    <div className="space-y-5">
      {/* SUB-NAVIGATION */}
      <div className="flex gap-2 overflow-x-auto pb-1">
        {tabDefs.map((tab) => {
          const Icon = tab.icon;
          const active = activeTab === tab.key;
          return (
            <button
              key={tab.key}
              type="button"
              onClick={() => setActiveTab(tab.key)}
              className={`flex min-h-[44px] shrink-0 items-center gap-2 whitespace-nowrap rounded-xl px-4 text-xs font-semibold transition-colors ${
                active
                  ? 'bg-blue-600 text-white'
                  : 'border border-slate-200 bg-white text-slate-700 hover:bg-slate-50 dark:border-slate-800 dark:bg-slate-900 dark:text-slate-300 dark:hover:bg-slate-800'
              }`}
            >
              <Icon className="h-4 w-4" />
              <span>{tab.label}</span>
            </button>
          );
        })}
      </div>

      {/* ==========================================
          1. VENTAS RÁPIDAS
          ========================================== */}
      {activeTab === 'ventas' && (
        <div className="grid grid-cols-1 gap-5 xl:grid-cols-12">
          {/* Left: Product Search & Catalog Touch Grid */}
          <div className="space-y-4 xl:col-span-7">
            <div className="rounded-2xl border border-slate-200 bg-white p-4 dark:border-slate-800 dark:bg-slate-900">
              <div className="flex flex-wrap gap-2">
                <input
                  type="number"
                  min="0.01"
                  step="any"
                  value={saleQtyInput}
                  onChange={(e) => setSaleQtyInput(Number(e.target.value || 1))}
                  className="min-h-[44px] w-20 rounded-xl border border-slate-200 bg-slate-50 px-3 text-center font-mono text-sm font-semibold tabular-nums dark:border-slate-700 dark:bg-slate-950"
                  title="Cantidad"
                />
                <div className="relative flex-1 min-w-[180px]">
                  <Search className="pointer-events-none absolute left-3 top-3.5 h-4 w-4 text-slate-400" />
                  <input
                    type="text"
                    value={saleSearch}
                    onChange={(e) => setSaleSearch(e.target.value)}
                    onKeyDown={handleSaleSearchKeyDown}
                    placeholder="Escanea código o busca artículo..."
                    className="min-h-[44px] w-full rounded-xl border border-slate-200 bg-slate-50 pl-9 pr-3 text-sm outline-none focus:border-blue-500 dark:border-slate-700 dark:bg-slate-950"
                  />
                </div>
                <button
                  type="button"
                  onClick={() => setQuickItemOpen(true)}
                  className="inline-flex min-h-[44px] items-center gap-1.5 rounded-xl border border-amber-500/40 bg-amber-500/10 px-3.5 text-xs font-semibold text-amber-700 hover:bg-amber-500/20 dark:text-amber-300"
                >
                  <Plus className="h-4 w-4" />
                  <span>Artículo Rápido</span>
                </button>
              </div>
            </div>

            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
              {filteredSaleCatalog.map((prod) => {
                const price = getPriceForClient(prod);
                const firstPhoto = prod.fotos?.[0];
                return (
                  <div
                    key={prod.codigo}
                    className="flex flex-col justify-between rounded-2xl border border-slate-200 bg-white p-3.5 dark:border-slate-800 dark:bg-slate-900"
                  >
                    <div className="flex gap-3">
                      {firstPhoto ? (
                        <button
                          type="button"
                          onClick={() => setGalleryPhotos({ title: prod.descripcion, photos: prod.fotos })}
                          className="h-14 w-14 shrink-0 overflow-hidden rounded-xl border border-slate-200 dark:border-slate-700"
                        >
                          <img
                            src={buildUploadUrl(company.id, firstPhoto)}
                            alt={prod.descripcion}
                            className="h-full w-full object-cover"
                          />
                        </button>
                      ) : (
                        <div className="flex h-14 w-14 shrink-0 items-center justify-center rounded-xl bg-slate-100 text-slate-400 dark:bg-slate-800">
                          <Package className="h-5 w-5" />
                        </div>
                      )}
                      <div className="min-w-0 flex-1">
                        <div className="truncate text-sm font-semibold text-slate-900 dark:text-white">
                          {prod.descripcion}
                        </div>
                        <div className="font-mono text-[11px] text-slate-500 tabular-nums">
                          {prod.codigo} · Stock: {prod.control_inventario === false ? '∞' : prod.stock}
                        </div>
                        <div className="mt-1 font-mono text-sm font-bold text-emerald-600 tabular-nums dark:text-emerald-400">
                          ${price.toFixed(2)}
                        </div>
                      </div>
                    </div>
                    <button
                      type="button"
                      onClick={() => addProductToCart(prod, saleQtyInput)}
                      className="mt-3 min-h-[42px] w-full rounded-xl bg-blue-600/10 text-xs font-semibold text-blue-600 hover:bg-blue-600 hover:text-white dark:bg-blue-500/15 dark:text-blue-400 dark:hover:bg-blue-600 dark:hover:text-white"
                    >
                      + Agregar al Carrito
                    </button>
                  </div>
                );
              })}
            </div>
          </div>

          {/* Right: Cart & Checkout */}
          <div className="space-y-4 xl:col-span-5">
            <div className="rounded-2xl border border-slate-200 bg-white p-5 dark:border-slate-800 dark:bg-slate-900">
              <div className="mb-3 flex items-center justify-between">
                <h2 className="text-base font-bold text-slate-900 dark:text-white">Ticket Actual</h2>
                <span className="font-mono text-xs text-slate-500 tabular-nums">{cart.length} líneas</span>
              </div>

              <div className="max-h-64 space-y-2 overflow-y-auto pr-1">
                {cart.length === 0 ? (
                  <p className="py-8 text-center text-xs text-slate-500">Escanea o selecciona artículos.</p>
                ) : (
                  cart.map((line, idx) => (
                    <div
                      key={`${line.codigo}-${idx}`}
                      className="flex items-center justify-between gap-2 rounded-xl border border-slate-200 bg-slate-50 p-2.5 dark:border-slate-800 dark:bg-slate-950"
                    >
                      <div className="min-w-0 flex-1">
                        <div className="truncate text-xs font-semibold text-slate-900 dark:text-white">
                          {line.descripcion}
                        </div>
                        <div className="font-mono text-[11px] text-slate-500 tabular-nums">
                          ${line.precio_venta.toFixed(2)} c/u
                        </div>
                      </div>
                      <div className="flex items-center gap-1.5">
                        <input
                          type="number"
                          min="0.01"
                          step="any"
                          value={line.cantidad}
                          onChange={(e) => {
                            const val = Math.max(0.01, Number(e.target.value || 1));
                            setCart((prev) => prev.map((it, i) => (i === idx ? { ...it, cantidad: val } : it)));
                          }}
                          className="h-9 w-16 rounded-lg border border-slate-200 bg-white px-2 text-center font-mono text-xs font-semibold tabular-nums dark:border-slate-700 dark:bg-slate-900"
                        />
                        <span className="w-16 text-right font-mono text-xs font-bold text-slate-900 tabular-nums dark:text-white">
                          ${(line.cantidad * line.precio_venta).toFixed(2)}
                        </span>
                        <button
                          type="button"
                          onClick={() => setCart((prev) => prev.filter((_, i) => i !== idx))}
                          className="flex h-9 w-9 items-center justify-center rounded-lg text-red-500 hover:bg-red-50 dark:hover:bg-red-950/30"
                        >
                          <Trash2 className="h-4 w-4" />
                        </button>
                      </div>
                    </div>
                  ))
                )}
              </div>

              <div className="mt-4 space-y-3 border-t border-slate-200 pt-4 dark:border-slate-800">
                <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
                  <div>
                    <label className="mb-1 block text-[11px] font-medium text-slate-500">Cliente</label>
                    <select
                      value={saleClient}
                      onChange={(e) => handleSelectSaleClient(e.target.value)}
                      className="min-h-[42px] w-full rounded-xl border border-slate-200 bg-slate-50 px-3 text-xs dark:border-slate-700 dark:bg-slate-950"
                    >
                      <option value="Mostrador">Mostrador (Público General)</option>
                      {clientes.map((c) => (
                        <option key={c.clave} value={c.nombre}>
                          {c.nombre} (Lista {c.num_precio})
                        </option>
                      ))}
                    </select>
                  </div>
                  <div>
                    <label className="mb-1 block text-[11px] font-medium text-slate-500">Método de Pago</label>
                    <select
                      value={salePayment}
                      onChange={(e) => setSalePayment(e.target.value)}
                      className="min-h-[42px] w-full rounded-xl border border-slate-200 bg-slate-50 px-3 text-xs dark:border-slate-700 dark:bg-slate-950"
                    >
                      <option value="Efectivo">Efectivo</option>
                      <option value="Tarjeta">Tarjeta</option>
                      <option value="Transferencia">Transferencia</option>
                      <option value="Cheque">Cheque</option>
                      <option value="Otro">Otro</option>
                      <option value="Crédito">Crédito</option>
                    </select>
                  </div>
                </div>

                <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
                  <select
                    value={saleOrigin}
                    onChange={(e) => setSaleOrigin(e.target.value as 'Local' | 'Linea')}
                    className="min-h-[42px] w-full rounded-xl border border-slate-200 bg-slate-50 px-3 text-xs dark:border-slate-700 dark:bg-slate-950"
                  >
                    <option value="Local">Canal: Tienda Local</option>
                    <option value="Linea">Canal: Venta en Línea</option>
                  </select>
                  <input
                    type="text"
                    placeholder="Referencia / Últ. 4 dígitos"
                    value={saleRef}
                    onChange={(e) => setSaleRef(e.target.value)}
                    className="min-h-[42px] w-full rounded-xl border border-slate-200 bg-slate-50 px-3 text-xs dark:border-slate-700 dark:bg-slate-950"
                  />
                </div>

                {/* Extra charges */}
                <div className="rounded-xl border border-slate-200 bg-slate-50 p-3 dark:border-slate-800 dark:bg-slate-950">
                  <div className="mb-2 text-[11px] font-semibold text-slate-600 dark:text-slate-300">
                    Cargos Adicionales (Envío, Propina, Empaque)
                  </div>
                  <div className="flex gap-1.5">
                    <input
                      type="text"
                      placeholder="Concepto"
                      value={extraConcept}
                      onChange={(e) => setExtraConcept(e.target.value)}
                      className="min-h-[38px] flex-1 rounded-lg border border-slate-200 bg-white px-2.5 text-xs dark:border-slate-700 dark:bg-slate-900"
                    />
                    <input
                      type="number"
                      placeholder="$"
                      value={extraAmount}
                      onChange={(e) => setExtraAmount(e.target.value)}
                      className="min-h-[38px] w-20 rounded-lg border border-slate-200 bg-white px-2.5 font-mono text-xs dark:border-slate-700 dark:bg-slate-900"
                    />
                    <button
                      type="button"
                      onClick={() => {
                        if (!extraConcept.trim() || !Number(extraAmount)) return;
                        setSaleExtraCharges((prev) => [
                          ...prev,
                          { concepto: extraConcept.trim(), monto: Number(extraAmount) },
                        ]);
                        setExtraConcept('');
                        setExtraAmount('');
                      }}
                      className="min-h-[38px] rounded-lg bg-slate-800 px-3 text-xs font-semibold text-white dark:bg-slate-700"
                    >
                      +
                    </button>
                  </div>
                  {saleExtraCharges.length > 0 && (
                    <div className="mt-2 space-y-1">
                      {saleExtraCharges.map((g, i) => (
                        <div key={i} className="flex items-center justify-between text-xs">
                          <span>{g.concepto}</span>
                          <span className="font-mono tabular-nums">
                            +${g.monto.toFixed(2)}{' '}
                            <button
                              type="button"
                              onClick={() => setSaleExtraCharges((p) => p.filter((_, idx) => idx !== i))}
                              className="ml-1 text-red-500"
                            >
                              ×
                            </button>
                          </span>
                        </div>
                      ))}
                    </div>
                  )}
                </div>

                <input
                  type="text"
                  placeholder="Comentarios del ticket..."
                  value={saleComment}
                  onChange={(e) => setSaleComment(e.target.value)}
                  className="min-h-[42px] w-full rounded-xl border border-slate-200 bg-slate-50 px-3 text-xs dark:border-slate-700 dark:bg-slate-950"
                />

                <div className="flex items-center justify-between border-t border-slate-200 pt-3 dark:border-slate-800">
                  <span className="text-sm font-semibold text-slate-600 dark:text-slate-300">Total a Cobrar</span>
                  <span className="font-mono text-2xl font-bold text-emerald-600 tabular-nums dark:text-emerald-400">
                    ${saleGrandTotal.toFixed(2)}
                  </span>
                </div>

                <button
                  type="button"
                  disabled={submittingSale}
                  onClick={submitSale}
                  className="flex min-h-[48px] w-full items-center justify-center gap-2 rounded-xl bg-emerald-600 text-sm font-bold text-white hover:bg-emerald-700 disabled:opacity-60"
                >
                  <CreditCard className="h-4 w-4" />
                  <span>{submittingSale ? 'Procesando...' : 'Cobrar y Emitir Ticket'}</span>
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* ==========================================
          2. CATÁLOGO BASE
          ========================================== */}
      {activeTab === 'catalogo' && (
        <div className="space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-slate-200 bg-white p-4 dark:border-slate-800 dark:bg-slate-900">
            <div className="relative flex-1 min-w-[200px]">
              <Search className="pointer-events-none absolute left-3 top-3.5 h-4 w-4 text-slate-400" />
              <input
                type="text"
                value={catSearch}
                onChange={(e) => setCatSearch(e.target.value)}
                placeholder="Buscar en catálogo..."
                className="min-h-[44px] w-full rounded-xl border border-slate-200 bg-slate-50 pl-9 pr-3 text-sm dark:border-slate-700 dark:bg-slate-950"
              />
            </div>
            <button
              type="button"
              onClick={openNewProduct}
              className="inline-flex min-h-[44px] items-center gap-2 rounded-xl bg-blue-600 px-4 text-sm font-semibold text-white hover:bg-blue-700"
            >
              <Plus className="h-4 w-4" />
              <span>Nuevo Artículo</span>
            </button>
          </div>

          <div className="overflow-x-auto rounded-2xl border border-slate-200 bg-white dark:border-slate-800 dark:bg-slate-900">
            <table className="w-full min-w-[700px] text-left text-sm">
              <thead className="border-b border-slate-200 bg-slate-50 text-xs uppercase text-slate-500 dark:border-slate-800 dark:bg-slate-950">
                <tr>
                  <th className="px-4 py-3">Código</th>
                  <th className="px-4 py-3">Descripción</th>
                  <th className="px-4 py-3">Categoría</th>
                  <th className="px-4 py-3 text-right">Costo Neto</th>
                  <th className="px-4 py-3 text-right">Precio 1</th>
                  <th className="px-4 py-3 text-right">Stock</th>
                  <th className="px-4 py-3 text-right">Acciones</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200 dark:divide-slate-800">
                {filteredCatalog.map((p) => (
                  <tr key={p.codigo} className="hover:bg-slate-50 dark:hover:bg-slate-800/40">
                    <td className="px-4 py-3 font-mono text-xs font-semibold tabular-nums">{p.codigo}</td>
                    <td className="px-4 py-3">
                      <div className="font-medium text-slate-900 dark:text-white">{p.descripcion}</div>
                      <div className="text-[11px] text-slate-500">{p.unidad} · IVA {p.impuestos}%</div>
                    </td>
                    <td className="px-4 py-3 text-xs text-slate-600 dark:text-slate-300">
                      {p.departamento} / {p.categoria}
                    </td>
                    <td className="px-4 py-3 text-right font-mono tabular-nums">${(p.costo_neto || 0).toFixed(2)}</td>
                    <td className="px-4 py-3 text-right font-mono font-bold text-emerald-600 tabular-nums dark:text-emerald-400">
                      ${(p.precio_1 || 0).toFixed(2)}
                    </td>
                    <td className="px-4 py-3 text-right font-mono tabular-nums">
                      {p.control_inventario === false ? '∞' : p.stock}
                    </td>
                    <td className="px-4 py-3 text-right">
                      <div className="inline-flex gap-1">
                        <button
                          type="button"
                          onClick={() => openEditProduct(p)}
                          className="flex h-9 w-9 items-center justify-center rounded-lg text-blue-600 hover:bg-blue-50 dark:text-blue-400 dark:hover:bg-blue-950/30"
                        >
                          <Edit3 className="h-4 w-4" />
                        </button>
                        <button
                          type="button"
                          onClick={() => deleteProduct(p.codigo)}
                          className="flex h-9 w-9 items-center justify-center rounded-lg text-red-500 hover:bg-red-50 dark:hover:bg-red-950/30"
                        >
                          <Trash2 className="h-4 w-4" />
                        </button>
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* ==========================================
          3. CLIENTES
          ========================================== */}
      {activeTab === 'clientes' && (
        <div className="space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-slate-200 bg-white p-4 dark:border-slate-800 dark:bg-slate-900">
            <input
              type="text"
              placeholder="Buscar cliente por nombre, clave o Gmail..."
              value={cliSearch}
              onChange={(e) => setCliSearch(e.target.value)}
              className="min-h-[44px] flex-1 min-w-[200px] rounded-xl border border-slate-200 bg-slate-50 px-3.5 text-sm dark:border-slate-700 dark:bg-slate-950"
            />
            <button
              type="button"
              onClick={() => {
                setCClave(`CLI-${Date.now().toString().slice(-4)}`);
                setCNombre('');
                setCAlias('');
                setCPriceNum('1');
                setCPhones(['']);
                setCEmails(['']);
                setCAddress('');
                setCCreditLimit('0');
                setCCreditDays('15');
                setCliFormOpen(true);
              }}
              className="inline-flex min-h-[44px] items-center gap-2 rounded-xl bg-blue-600 px-4 text-sm font-semibold text-white hover:bg-blue-700"
            >
              <Plus className="h-4 w-4" />
              <span>Nuevo Cliente</span>
            </button>
          </div>

          <div className="grid grid-cols-1 gap-3 md:grid-cols-2 xl:grid-cols-3">
            {clientes
              .filter(
                (c) =>
                  !cliSearch.trim() ||
                  c.nombre.toLowerCase().includes(cliSearch.toLowerCase()) ||
                  c.clave.toLowerCase().includes(cliSearch.toLowerCase()) ||
                  c.correos.some((m) => m.toLowerCase().includes(cliSearch.toLowerCase()))
              )
              .map((c) => {
                const debt = getClientDebt(c.nombre);
                return (
                  <div
                    key={c.clave}
                    className="flex flex-col justify-between rounded-2xl border border-slate-200 bg-white p-4 dark:border-slate-800 dark:bg-slate-900"
                  >
                    <div>
                      <div className="flex items-start justify-between gap-2">
                        <div>
                          <h3 className="font-bold text-slate-900 dark:text-white">{c.nombre}</h3>
                          <p className="font-mono text-xs text-slate-500">
                            {c.clave} · Lista {c.num_precio}
                          </p>
                        </div>
                        <span
                          className={`font-mono text-sm font-bold tabular-nums ${
                            debt > 0 ? 'text-red-600 dark:text-red-400' : 'text-emerald-600 dark:text-emerald-400'
                          }`}
                        >
                          ${debt.toFixed(2)}
                        </span>
                      </div>
                      {c.correos?.length > 0 && (
                        <p className="mt-2 truncate text-xs text-slate-500">{c.correos.join(', ')}</p>
                      )}
                      {c.telefonos?.length > 0 && (
                        <p className="text-xs text-slate-500">{c.telefonos.join(', ')}</p>
                      )}
                    </div>
                    <div className="mt-4 flex gap-2 border-t border-slate-200 pt-3 dark:border-slate-800">
                      <button
                        type="button"
                        onClick={() => setLedgerClient(c)}
                        className="min-h-[38px] flex-1 rounded-xl bg-emerald-600/10 text-xs font-semibold text-emerald-700 hover:bg-emerald-600/20 dark:text-emerald-400"
                      >
                        Estado / Abonos
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          setCClave(c.clave);
                          setCNombre(c.nombre);
                          setCAlias(c.alias || '');
                          setCPriceNum(String(c.num_precio || 1));
                          setCPhones(c.telefonos.length ? c.telefonos : ['']);
                          setCEmails(c.correos.length ? c.correos : ['']);
                          setCAddress(c.domicilios?.[0]?.direccion || '');
                          setCCreditLimit(String(c.limite_credito || 0));
                          setCCreditDays(String(c.dias_credito || 15));
                          setCliFormOpen(true);
                        }}
                        className="flex h-9 w-9 items-center justify-center rounded-xl text-blue-600 hover:bg-blue-50 dark:text-blue-400"
                      >
                        <Edit3 className="h-4 w-4" />
                      </button>
                      <button
                        type="button"
                        onClick={() =>
                          apiRequest(`/api/pos/clients/${encodeURIComponent(c.clave)}`, { method: 'DELETE' })
                        }
                        className="flex h-9 w-9 items-center justify-center rounded-xl text-red-500 hover:bg-red-50"
                      >
                        <Trash2 className="h-4 w-4" />
                      </button>
                    </div>
                  </div>
                );
              })}
          </div>
        </div>
      )}

      {/* ==========================================
          4. PROVEEDORES
          ========================================== */}
      {activeTab === 'proveedores' && (
        <div className="space-y-4">
          <div className="flex items-center justify-between rounded-2xl border border-slate-200 bg-white p-4 dark:border-slate-800 dark:bg-slate-900">
            <h2 className="text-base font-bold text-slate-900 dark:text-white">Directorio de Proveedores</h2>
            <button
              type="button"
              onClick={() => {
                setSNombre('');
                setSAlias('');
                setSLogo('');
                setSPhones(['']);
                setSEmails(['']);
                setSAddress('');
                setSComment('');
                setSupFormOpen(true);
              }}
              className="inline-flex min-h-[44px] items-center gap-2 rounded-xl bg-blue-600 px-4 text-sm font-semibold text-white hover:bg-blue-700"
            >
              <Plus className="h-4 w-4" />
              <span>Nuevo Proveedor</span>
            </button>
          </div>
          <div className="grid grid-cols-1 gap-3 md:grid-cols-2 lg:grid-cols-3">
            {proveedores.map((s) => (
              <div
                key={s.nombre}
                className="flex flex-col justify-between rounded-2xl border border-slate-200 bg-white p-4 dark:border-slate-800 dark:bg-slate-900"
              >
                <div className="flex items-center gap-3">
                  {s.logo ? (
                    <img
                      src={buildUploadUrl(company.id, s.logo)}
                      alt={s.nombre}
                      className="h-12 w-12 rounded-xl object-contain border border-slate-200 dark:border-slate-700"
                    />
                  ) : (
                    <div className="flex h-12 w-12 items-center justify-center rounded-xl bg-slate-100 text-slate-500 dark:bg-slate-800">
                      <Truck className="h-5 w-5" />
                    </div>
                  )}
                  <div className="min-w-0">
                    <div className="truncate font-bold text-slate-900 dark:text-white">{s.nombre}</div>
                    {s.alias && <div className="text-xs text-slate-500">{s.alias}</div>}
                  </div>
                </div>
                <div className="mt-3 space-y-1 text-xs text-slate-500">
                  {s.correos?.length > 0 && <div className="truncate">{s.correos.join(', ')}</div>}
                  {s.telefonos?.length > 0 && <div>{s.telefonos.join(', ')}</div>}
                  {s.domicilio && <div className="truncate">{s.domicilio}</div>}
                </div>
                <div className="mt-3 flex justify-end gap-1 border-t border-slate-200 pt-3 dark:border-slate-800">
                  <button
                    type="button"
                    onClick={() => {
                      setSNombre(s.nombre);
                      setSAlias(s.alias || '');
                      setSLogo(s.logo || '');
                      setSPhones(s.telefonos.length ? s.telefonos : ['']);
                      setSEmails(s.correos.length ? s.correos : ['']);
                      setSAddress(s.domicilio || '');
                      setSComment(s.comentario || '');
                      setSupFormOpen(true);
                    }}
                    className="flex h-9 w-9 items-center justify-center rounded-lg text-blue-600 hover:bg-blue-50"
                  >
                    <Edit3 className="h-4 w-4" />
                  </button>
                  <button
                    type="button"
                    onClick={() =>
                      apiRequest(`/api/pos/suppliers/${encodeURIComponent(s.nombre)}`, { method: 'DELETE' })
                    }
                    className="flex h-9 w-9 items-center justify-center rounded-lg text-red-500 hover:bg-red-50"
                  >
                    <Trash2 className="h-4 w-4" />
                  </button>
                </div>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* ==========================================
          5. FLUJO Y ARQUEO DE CAJA
          ========================================== */}
      {activeTab === 'caja' && (
        <div className="grid grid-cols-1 gap-5 lg:grid-cols-12">
          <div className="space-y-4 lg:col-span-4">
            <div className="rounded-2xl border border-slate-200 bg-white p-5 dark:border-slate-800 dark:bg-slate-900">
              <div className="text-xs font-medium text-slate-500">Efectivo Físico Actual en Caja</div>
              <div className="mt-1 font-mono text-3xl font-bold text-emerald-600 tabular-nums dark:text-emerald-400">
                ${cashEffectivoBalance.toFixed(2)}
              </div>
              <button
                type="button"
                onClick={() => setCorteModalOpen(true)}
                className="mt-4 flex min-h-[44px] w-full items-center justify-center gap-2 rounded-xl bg-amber-600 text-xs font-bold text-white hover:bg-amber-700"
              >
                <Printer className="h-4 w-4" />
                <span>Realizar Corte de Caja</span>
              </button>
            </div>

            <form
              onSubmit={async (e) => {
                e.preventDefault();
                const montoNum = Number(cashAmount);
                const clientTxId = makeClientTxId('cash');
                const payload = {
                  clientTxId,
                  tipo: cashType,
                  monto: montoNum,
                  concepto: cashConcept,
                  metodo_pago: cashMethod,
                };
                const applyOfflineCash = () => {
                  const nowD = new Date();
                  const fechaStr = `${getTodayPrefix()} ${nowD.toLocaleTimeString('es-MX', {
                    hour: '2-digit',
                    minute: '2-digit',
                  })} (Offline)`;
                  enqueueOfflineOp({
                    clientTxId,
                    companyId: company.id,
                    kind: 'cash',
                    endpoint: '/api/pos/cash',
                    method: 'POST',
                    payload,
                    summary: `${cashType}: ${cashConcept}`,
                    metodoPago: cashMethod,
                    total: montoNum,
                    registradoPor: username,
                    createdAtIso: nowD.toISOString(),
                  });
                  onLocalBootstrapUpdate?.((prev) => ({
                    ...prev,
                    caja: [
                      ...prev.caja,
                      {
                        id: clientTxId,
                        fecha_hora: fechaStr,
                        tipo: cashType,
                        monto: montoNum,
                        concepto: `${cashConcept} (Offline)`,
                        metodo_pago: cashMethod,
                        usuario: username,
                      },
                    ],
                  }));
                  setCashAmount('');
                  setCashConcept('');
                  notify(
                    'Movimiento Guardado Offline',
                    `${cashType} por $${montoNum.toFixed(2)} en cola de sincronización.`
                  );
                };

                if (!navigator.onLine) {
                  applyOfflineCash();
                  return;
                }

                try {
                  await apiRequest('/api/pos/cash', {
                    method: 'POST',
                    body: JSON.stringify(payload),
                  });
                  void syncTransactionToCloud({
                    companyId: company.id,
                    clientTxId,
                    kind: 'cash',
                    metodoPago: cashMethod,
                    total: montoNum,
                    concepto: `${cashType}: ${cashConcept}`,
                    registradoPor: username,
                    status: 'synced',
                  });
                  setCashAmount('');
                  setCashConcept('');
                  notify('Caja Actualizada', `${cashType} registrada.`);
                } catch (err) {
                  if (isOfflineNetworkError(err)) {
                    applyOfflineCash();
                  } else {
                    notify('Error', (err as Error).message);
                  }
                }
              }}
              className="space-y-3 rounded-2xl border border-slate-200 bg-white p-5 dark:border-slate-800 dark:bg-slate-900"
            >
              <h3 className="text-sm font-bold text-slate-900 dark:text-white">Registrar Movimiento</h3>
              <select
                value={cashType}
                onChange={(e) => setCashType(e.target.value as 'Entrada' | 'Salida')}
                className="min-h-[44px] w-full rounded-xl border border-slate-200 bg-slate-50 px-3 text-sm dark:border-slate-700 dark:bg-slate-950"
              >
                <option value="Entrada">Fondo / Entrada (+)</option>
                <option value="Salida">Retiro / Gasto (-)</option>
              </select>
              <input
                type="number"
                step="any"
                min="0.01"
                required
                placeholder="Monto ($)"
                value={cashAmount}
                onChange={(e) => setCashAmount(e.target.value)}
                className="min-h-[44px] w-full rounded-xl border border-slate-200 bg-slate-50 px-3 font-mono text-sm dark:border-slate-700 dark:bg-slate-950"
              />
              <input
                type="text"
                required
                placeholder="Concepto (ej. Fondo inicial, Pago paquetería)"
                value={cashConcept}
                onChange={(e) => setCashConcept(e.target.value)}
                className="min-h-[44px] w-full rounded-xl border border-slate-200 bg-slate-50 px-3 text-sm dark:border-slate-700 dark:bg-slate-950"
              />
              <select
                value={cashMethod}
                onChange={(e) => setCashMethod(e.target.value)}
                className="min-h-[44px] w-full rounded-xl border border-slate-200 bg-slate-50 px-3 text-sm dark:border-slate-700 dark:bg-slate-950"
              >
                <option value="Efectivo">Efectivo</option>
                <option value="Tarjeta">Tarjeta</option>
                <option value="Transferencia">Transferencia</option>
              </select>
              <button
                type="submit"
                className="min-h-[44px] w-full rounded-xl bg-blue-600 text-sm font-semibold text-white hover:bg-blue-700"
              >
                Registrar en Caja
              </button>
            </form>
          </div>

          <div className="space-y-3 rounded-2xl border border-slate-200 bg-white p-5 dark:border-slate-800 dark:bg-slate-900 lg:col-span-8">
            <div className="flex flex-wrap gap-2">
              <input
                type="date"
                value={cashFilterDate}
                onChange={(e) => setCashFilterDate(e.target.value)}
                className="min-h-[40px] rounded-xl border border-slate-200 bg-slate-50 px-3 text-xs dark:border-slate-700 dark:bg-slate-950"
              />
              <select
                value={cashFilterType}
                onChange={(e) => setCashFilterType(e.target.value)}
                className="min-h-[40px] rounded-xl border border-slate-200 bg-slate-50 px-3 text-xs dark:border-slate-700 dark:bg-slate-950"
              >
                <option value="Todos">Todos los tipos</option>
                <option value="Entrada">Entradas</option>
                <option value="Salida">Salidas</option>
                <option value="Corte">Cortes</option>
              </select>
              <select
                value={cashFilterMethod}
                onChange={(e) => setCashFilterMethod(e.target.value)}
                className="min-h-[40px] rounded-xl border border-slate-200 bg-slate-50 px-3 text-xs dark:border-slate-700 dark:bg-slate-950"
              >
                <option value="Todos">Todos los métodos</option>
                <option value="Efectivo">Efectivo</option>
                <option value="Tarjeta">Tarjeta</option>
                <option value="Transferencia">Transferencia</option>
              </select>
            </div>
            <div className="max-h-[460px] space-y-2 overflow-y-auto">
              {filteredCaja.map((m) => (
                <div
                  key={m.id}
                  className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-slate-200 bg-slate-50 px-3.5 py-2.5 dark:border-slate-800 dark:bg-slate-950"
                >
                  <div>
                    <div className="text-sm font-semibold text-slate-900 dark:text-white">{m.concepto}</div>
                    <div className="font-mono text-[11px] text-slate-500 tabular-nums">
                      {m.fecha_hora} · {m.metodo_pago} · {m.usuario}
                    </div>
                  </div>
                  <span
                    className={`font-mono text-sm font-bold tabular-nums ${
                      m.tipo === 'Salida'
                        ? 'text-red-600 dark:text-red-400'
                        : m.tipo === 'Corte'
                        ? 'text-amber-600 dark:text-amber-400'
                        : 'text-emerald-600 dark:text-emerald-400'
                    }`}
                  >
                    {m.tipo === 'Salida' ? '-' : '+'}${m.monto.toFixed(2)}
                  </span>
                </div>
              ))}
            </div>
          </div>
        </div>
      )}

      {/* ==========================================
          6. CONSULTAS & DEVOLUCIONES
          ========================================== */}
      {activeTab === 'consultas' && (
        <div className="space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-slate-200 bg-white p-4 dark:border-slate-800 dark:bg-slate-900">
            <div className="flex gap-1.5">
              {(['hoy', 'mes', 'anio', 'todo'] as const).map((p) => (
                <button
                  key={p}
                  type="button"
                  onClick={() => setConsPeriod(p)}
                  className={`min-h-[38px] rounded-xl px-3 text-xs font-semibold capitalize ${
                    consPeriod === p
                      ? 'bg-blue-600 text-white'
                      : 'bg-slate-100 text-slate-700 dark:bg-slate-800 dark:text-slate-300'
                  }`}
                >
                  {p === 'anio' ? 'Año' : p}
                </button>
              ))}
            </div>
            <div className="flex gap-1.5">
              {(['ventas', 'cotizaciones', 'compras'] as const).map((v) => (
                <button
                  key={v}
                  type="button"
                  onClick={() => setConsSubView(v)}
                  className={`min-h-[38px] rounded-xl px-3 text-xs font-semibold capitalize ${
                    consSubView === v
                      ? 'bg-emerald-600 text-white'
                      : 'bg-slate-100 text-slate-700 dark:bg-slate-800 dark:text-slate-300'
                  }`}
                >
                  {v}
                </button>
              ))}
            </div>
            <input
              type="text"
              placeholder="Filtrar por folio, cliente o proveedor..."
              value={consSearch}
              onChange={(e) => setConsSearch(e.target.value)}
              className="min-h-[40px] flex-1 min-w-[200px] rounded-xl border border-slate-200 bg-slate-50 px-3 text-xs dark:border-slate-700 dark:bg-slate-950"
            />
          </div>

          {consSubView === 'ventas' && (
            <div className="space-y-2">
              {[...ventas]
                .reverse()
                .filter(
                  (v) =>
                    matchesPeriod(v.fecha_registro) &&
                    (!consSearch.trim() ||
                      String(v.id).includes(consSearch) ||
                      v.cliente.toLowerCase().includes(consSearch.toLowerCase()))
                )
                .map((v) => (
                  <div
                    key={v.id}
                    className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-slate-200 bg-white p-4 dark:border-slate-800 dark:bg-slate-900"
                  >
                    <div>
                      <div className="flex items-center gap-2">
                        <span className="font-mono text-sm font-bold text-slate-900 tabular-nums dark:text-white">
                          Ticket #{v.id}
                        </span>
                        <span className="text-xs font-medium text-slate-500">{v.origen}</span>
                        {v.devuelta_totalmente && (
                          <span className="text-xs font-bold text-red-600 dark:text-red-400">DEVUELTO</span>
                        )}
                      </div>
                      <div className="text-xs text-slate-500">
                        {v.cliente} · {v.metodo_pago} · {v.fecha_registro} · Cajero: {v.registrado_por}
                      </div>
                    </div>
                    <div className="flex items-center gap-3">
                      <span className="font-mono text-base font-bold text-emerald-600 tabular-nums dark:text-emerald-400">
                        ${v.total.toFixed(2)}
                      </span>
                      <button
                        type="button"
                        onClick={() => openSaleDetail(v)}
                        className="min-h-[38px] rounded-xl bg-blue-600/10 px-3 text-xs font-semibold text-blue-600 hover:bg-blue-600/20 dark:text-blue-400"
                      >
                        Detalle / Devolver
                      </button>
                    </div>
                  </div>
                ))}
            </div>
          )}

          {consSubView === 'cotizaciones' && (
            <div className="space-y-2">
              {[...cotizaciones]
                .reverse()
                .filter((q) => matchesPeriod(q.fecha_registro))
                .map((q) => (
                  <div
                    key={q.id}
                    className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-slate-200 bg-white p-4 dark:border-slate-800 dark:bg-slate-900"
                  >
                    <div>
                      <div className="font-mono text-sm font-bold text-slate-900 dark:text-white">
                        Cotización #{q.id} · {q.estado}
                      </div>
                      <div className="text-xs text-slate-500">
                        {q.cliente} · {q.fecha_registro} · Vigencia: {q.vigencia || 'N/A'}
                      </div>
                    </div>
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="font-mono text-base font-bold tabular-nums">${q.total.toFixed(2)}</span>
                      <button
                        type="button"
                        onClick={() => setPrintedQuote(q)}
                        className="min-h-[38px] rounded-xl border border-slate-200 px-3 text-xs font-semibold dark:border-slate-700"
                      >
                        Imprimir
                      </button>
                      {q.estado === 'Pendiente' && (
                        <>
                          <button
                            type="button"
                            onClick={() => convertQuoteToSale(q)}
                            className="min-h-[38px] rounded-xl bg-emerald-600 px-3 text-xs font-semibold text-white hover:bg-emerald-700"
                          >
                            Convertir a Venta
                          </button>
                          <button
                            type="button"
                            onClick={() =>
                              apiRequest(`/api/pos/quotes/${q.id}`, {
                                method: 'PATCH',
                                body: JSON.stringify({ estado: 'Cancelada' }),
                              })
                            }
                            className="min-h-[38px] rounded-xl bg-red-600/10 px-3 text-xs font-semibold text-red-600"
                          >
                            Cancelar
                          </button>
                        </>
                      )}
                    </div>
                  </div>
                ))}
            </div>
          )}

          {consSubView === 'compras' && (
            <div className="space-y-2">
              {[...compras]
                .reverse()
                .filter((c) => matchesPeriod(c.fecha_registro))
                .map((c) => (
                  <div
                    key={c.id}
                    className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-slate-200 bg-white p-4 dark:border-slate-800 dark:bg-slate-900"
                  >
                    <div>
                      <div className="font-mono text-sm font-bold text-slate-900 dark:text-white">
                        Compra #{c.id} · {c.proveedor} ({c.estado})
                      </div>
                      <div className="text-xs text-slate-500">
                        Factura: {c.folio_factura || 'S/N'} · {c.fecha_registro}
                      </div>
                    </div>
                    <div className="flex items-center gap-3">
                      <span className="font-mono text-base font-bold text-amber-600 tabular-nums dark:text-amber-400">
                        ${c.total.toFixed(2)}
                      </span>
                      <button
                        type="button"
                        onClick={() => setDetailPurchase(c)}
                        className="min-h-[38px] rounded-xl border border-slate-200 px-3 text-xs font-semibold dark:border-slate-700"
                      >
                        Ver Partidas
                      </button>
                    </div>
                  </div>
                ))}
            </div>
          )}
        </div>
      )}

      {/* ==========================================
          7. COTIZACIONES
          ========================================== */}
      {activeTab === 'cotizaciones' && (
        <div className="grid grid-cols-1 gap-5 lg:grid-cols-12">
          <div className="space-y-4 rounded-2xl border border-slate-200 bg-white p-5 dark:border-slate-800 dark:bg-slate-900 lg:col-span-6">
            <div className="flex items-center justify-between">
              <h2 className="text-base font-bold text-slate-900 dark:text-white">Agregar a Cotización</h2>
              <button
                type="button"
                onClick={() => setQuickQuoteOpen(true)}
                className="min-h-[40px] rounded-xl bg-amber-500/15 px-3 text-xs font-semibold text-amber-700 dark:text-amber-300"
              >
                + Partida Libre c/ Impuestos
              </button>
            </div>
            <input
              type="text"
              placeholder="Buscar artículo del catálogo..."
              value={quoteSearch}
              onChange={(e) => setQuoteSearch(e.target.value)}
              className="min-h-[44px] w-full rounded-xl border border-slate-200 bg-slate-50 px-3.5 text-sm dark:border-slate-700 dark:bg-slate-950"
            />
            <div className="max-h-72 space-y-2 overflow-y-auto">
              {inventario
                .filter(
                  (p) =>
                    !quoteSearch.trim() ||
                    p.descripcion.toLowerCase().includes(quoteSearch.toLowerCase()) ||
                    p.codigo.toLowerCase().includes(quoteSearch.toLowerCase())
                )
                .slice(0, 15)
                .map((p) => (
                  <button
                    key={p.codigo}
                    type="button"
                    onClick={() =>
                      setQuoteItems((prev) => [
                        ...prev,
                        { descripcion: p.descripcion, cantidad: 1, precio_venta: p.precio_1 || 0 },
                      ])
                    }
                    className="flex min-h-[44px] w-full items-center justify-between rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 text-left text-xs hover:border-blue-500 dark:border-slate-800 dark:bg-slate-950"
                  >
                    <span className="font-medium text-slate-900 dark:text-white">{p.descripcion}</span>
                    <span className="font-mono font-bold text-emerald-600 tabular-nums">
                      ${(p.precio_1 || 0).toFixed(2)}
                    </span>
                  </button>
                ))}
            </div>
          </div>

          <div className="space-y-4 rounded-2xl border border-slate-200 bg-white p-5 dark:border-slate-800 dark:bg-slate-900 lg:col-span-6">
            <h2 className="text-base font-bold text-slate-900 dark:text-white">Resumen de Cotización</h2>
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <select
                value={quoteClient}
                onChange={(e) => setQuoteClient(e.target.value)}
                className="min-h-[44px] rounded-xl border border-slate-200 bg-slate-50 px-3 text-sm dark:border-slate-700 dark:bg-slate-950"
              >
                <option value="Público General">Público General</option>
                {clientes.map((c) => (
                  <option key={c.clave} value={c.nombre}>
                    {c.nombre}
                  </option>
                ))}
              </select>
              <input
                type="date"
                value={quoteValidity}
                onChange={(e) => setQuoteValidity(e.target.value)}
                className="min-h-[44px] rounded-xl border border-slate-200 bg-slate-50 px-3 text-sm dark:border-slate-700 dark:bg-slate-950"
              />
            </div>

            <div className="max-h-56 space-y-2 overflow-y-auto">
              {quoteItems.map((it, idx) => (
                <div
                  key={idx}
                  className="flex items-center justify-between gap-2 rounded-xl border border-slate-200 bg-slate-50 p-2.5 text-xs dark:border-slate-800 dark:bg-slate-950"
                >
                  <span className="flex-1 truncate font-medium">{it.descripcion}</span>
                  <input
                    type="number"
                    min="1"
                    value={it.cantidad}
                    onChange={(e) =>
                      setQuoteItems((prev) =>
                        prev.map((x, i) => (i === idx ? { ...x, cantidad: Number(e.target.value || 1) } : x))
                      )
                    }
                    className="h-8 w-14 rounded-lg border border-slate-200 bg-white text-center font-mono dark:border-slate-700 dark:bg-slate-900"
                  />
                  <span className="font-mono font-bold tabular-nums">
                    ${(it.cantidad * it.precio_venta).toFixed(2)}
                  </span>
                  <button
                    type="button"
                    onClick={() => setQuoteItems((p) => p.filter((_, i) => i !== idx))}
                    className="text-red-500"
                  >
                    <Trash2 className="h-4 w-4" />
                  </button>
                </div>
              ))}
            </div>

            <div className="flex items-center justify-between border-t border-slate-200 pt-3 dark:border-slate-800">
              <span className="text-sm font-semibold">Total Cotizado</span>
              <span className="font-mono text-xl font-bold text-blue-600 tabular-nums dark:text-blue-400">
                ${quoteItems.reduce((s, i) => s + i.cantidad * i.precio_venta, 0).toFixed(2)}
              </span>
            </div>

            <button
              type="button"
              onClick={async () => {
                if (quoteItems.length === 0) return;
                const total = quoteItems.reduce((s, i) => s + i.cantidad * i.precio_venta, 0);
                const clientTxId = makeClientTxId('quote');
                const payload = {
                  clientTxId,
                  cliente: quoteClient,
                  vigencia: quoteValidity,
                  productos: quoteItems,
                  total,
                };
                const applyOfflineQuote = () => {
                  const nowD = new Date();
                  const nextId = Math.max(1000, ...cotizaciones.map((q) => Number(q.id || 0))) + 1;
                  const offlineQuote: QuoteRecord = {
                    id: nextId,
                    fecha_registro: `${getTodayPrefix()} (Offline)`,
                    cliente: quoteClient,
                    vigencia: quoteValidity,
                    productos: quoteItems,
                    total,
                    estado: 'Pendiente',
                    registrado_por: username,
                  };
                  enqueueOfflineOp({
                    clientTxId,
                    companyId: company.id,
                    kind: 'quote',
                    endpoint: '/api/pos/quotes',
                    method: 'POST',
                    payload,
                    summary: `Cotización #${nextId} (${quoteClient})`,
                    cliente: quoteClient,
                    total,
                    registradoPor: username,
                    createdAtIso: nowD.toISOString(),
                  });
                  onLocalBootstrapUpdate?.((prev) => ({
                    ...prev,
                    cotizaciones: [...prev.cotizaciones, offlineQuote],
                  }));
                  setQuoteItems([]);
                  setPrintedQuote(offlineQuote);
                  notify('Cotización Guardada Offline', 'Lista para imprimir; se subirá al volver la señal.');
                };

                if (!navigator.onLine) {
                  applyOfflineQuote();
                  return;
                }

                try {
                  const list = await apiRequest<QuoteRecord[]>('/api/pos/quotes', {
                    method: 'POST',
                    body: JSON.stringify(payload),
                  });
                  const created = list[list.length - 1];
                  void syncTransactionToCloud({
                    companyId: company.id,
                    clientTxId,
                    kind: 'quote',
                    folio: String(created?.id || ''),
                    cliente: quoteClient,
                    total,
                    concepto: `Cotización #${created?.id || ''}`,
                    registradoPor: username,
                    status: 'synced',
                  });
                  setQuoteItems([]);
                  setPrintedQuote(created);
                  notify('Cotización Guardada', 'Registrada y lista para imprimir.');
                } catch (err) {
                  if (isOfflineNetworkError(err)) {
                    applyOfflineQuote();
                  } else {
                    notify('Error', (err as Error).message);
                  }
                }
              }}
              className="min-h-[44px] w-full rounded-xl bg-blue-600 text-sm font-semibold text-white hover:bg-blue-700"
            >
              Guardar e Imprimir Cotización
            </button>
          </div>
        </div>
      )}

      {/* ==========================================
          8. COMPRAS / ENTRADAS
          ========================================== */}
      {activeTab === 'compras' && (
        <div className="grid grid-cols-1 gap-5 lg:grid-cols-12">
          <div className="space-y-4 rounded-2xl border border-slate-200 bg-white p-5 dark:border-slate-800 dark:bg-slate-900 lg:col-span-6">
            <h2 className="text-base font-bold text-slate-900 dark:text-white">Datos de Factura / Entrada</h2>
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <select
                value={purSupplier}
                onChange={(e) => setPurSupplier(e.target.value)}
                className="min-h-[44px] rounded-xl border border-slate-200 bg-slate-50 px-3 text-sm dark:border-slate-700 dark:bg-slate-950"
              >
                <option value="">Proveedor General</option>
                {proveedores.map((p) => (
                  <option key={p.nombre} value={p.nombre}>
                    {p.nombre}
                  </option>
                ))}
              </select>
              <input
                type="text"
                placeholder="Folio Factura / Nota"
                value={purFolio}
                onChange={(e) => setPurFolio(e.target.value)}
                className="min-h-[44px] rounded-xl border border-slate-200 bg-slate-50 px-3 text-sm dark:border-slate-700 dark:bg-slate-950"
              />
              <input
                type="date"
                value={purInvoiceDate}
                onChange={(e) => setPurInvoiceDate(e.target.value)}
                className="min-h-[44px] rounded-xl border border-slate-200 bg-slate-50 px-3 text-sm dark:border-slate-700 dark:bg-slate-950"
              />
              <select
                value={purStatus}
                onChange={(e) => setPurStatus(e.target.value as 'Pendiente' | 'Pagada')}
                className="min-h-[44px] rounded-xl border border-slate-200 bg-slate-50 px-3 text-sm dark:border-slate-700 dark:bg-slate-950"
              >
                <option value="Pagada">Pagada (Descuenta de Caja si Efectivo)</option>
                <option value="Pendiente">Pendiente de Pago</option>
              </select>
            </div>

            <input
              type="text"
              placeholder="Buscar producto existente para reabastecer..."
              value={purSearch}
              onChange={(e) => setPurSearch(e.target.value)}
              className="min-h-[44px] w-full rounded-xl border border-slate-200 bg-slate-50 px-3 text-sm dark:border-slate-700 dark:bg-slate-950"
            />
            <div className="max-h-40 space-y-1.5 overflow-y-auto">
              {inventario
                .filter(
                  (p) =>
                    !purSearch.trim() ||
                    p.descripcion.toLowerCase().includes(purSearch.toLowerCase()) ||
                    p.codigo.toLowerCase().includes(purSearch.toLowerCase())
                )
                .slice(0, 10)
                .map((p) => (
                  <button
                    key={p.codigo}
                    type="button"
                    onClick={() =>
                      setPurItems((prev) => [
                        ...prev,
                        {
                          codigo: p.codigo,
                          descripcion: p.descripcion,
                          cantidad: 1,
                          precio_compra: p.costo_neto || 0,
                        },
                      ])
                    }
                    className="flex min-h-[40px] w-full items-center justify-between rounded-xl border border-slate-200 bg-slate-50 px-3 text-xs hover:border-blue-500 dark:border-slate-800 dark:bg-slate-950"
                  >
                    <span>{p.descripcion}</span>
                    <span className="font-mono text-slate-500">${(p.costo_neto || 0).toFixed(2)}</span>
                  </button>
                ))}
            </div>

            <div className="rounded-xl border border-slate-200 bg-slate-50 p-3 dark:border-slate-800 dark:bg-slate-950">
              <div className="mb-2 text-xs font-semibold">O dar de alta artículo nuevo en la compra:</div>
              <div className="grid grid-cols-2 gap-2">
                <input
                  type="text"
                  placeholder="Código"
                  value={purNewCode}
                  onChange={(e) => setPurNewCode(e.target.value)}
                  className="min-h-[38px] rounded-lg border border-slate-200 bg-white px-2.5 text-xs dark:border-slate-700 dark:bg-slate-900"
                />
                <input
                  type="text"
                  placeholder="Descripción"
                  value={purNewDesc}
                  onChange={(e) => setPurNewDesc(e.target.value)}
                  className="min-h-[38px] rounded-lg border border-slate-200 bg-white px-2.5 text-xs dark:border-slate-700 dark:bg-slate-900"
                />
                <input
                  type="number"
                  placeholder="Cant."
                  value={purNewQty}
                  onChange={(e) => setPurNewQty(e.target.value)}
                  className="min-h-[38px] rounded-lg border border-slate-200 bg-white px-2.5 font-mono text-xs dark:border-slate-700 dark:bg-slate-900"
                />
                <input
                  type="number"
                  step="any"
                  placeholder="Costo Unit."
                  value={purNewCost}
                  onChange={(e) => setPurNewCost(e.target.value)}
                  className="min-h-[38px] rounded-lg border border-slate-200 bg-white px-2.5 font-mono text-xs dark:border-slate-700 dark:bg-slate-900"
                />
              </div>
              <button
                type="button"
                onClick={() => {
                  if (!purNewCode.trim() || !purNewDesc.trim()) return;
                  setPurItems((prev) => [
                    ...prev,
                    {
                      codigo: purNewCode.trim(),
                      descripcion: purNewDesc.trim(),
                      cantidad: Number(purNewQty || 1),
                      precio_compra: Number(purNewCost || 0),
                    },
                  ]);
                  setPurNewCode('');
                  setPurNewDesc('');
                }}
                className="mt-2 min-h-[38px] w-full rounded-lg bg-slate-800 text-xs font-semibold text-white dark:bg-slate-700"
              >
                + Añadir a Compra
              </button>
            </div>
          </div>

          <div className="space-y-4 rounded-2xl border border-slate-200 bg-white p-5 dark:border-slate-800 dark:bg-slate-900 lg:col-span-6">
            <h2 className="text-base font-bold text-slate-900 dark:text-white">Partidas de Entrada</h2>
            <div className="max-h-56 space-y-2 overflow-y-auto">
              {purItems.map((it, idx) => (
                <div
                  key={idx}
                  className="flex items-center justify-between gap-2 rounded-xl border border-slate-200 bg-slate-50 p-2.5 text-xs dark:border-slate-800 dark:bg-slate-950"
                >
                  <span className="flex-1 truncate font-medium">{it.descripcion}</span>
                  <input
                    type="number"
                    min="0.01"
                    step="any"
                    value={it.cantidad}
                    onChange={(e) =>
                      setPurItems((prev) =>
                        prev.map((x, i) => (i === idx ? { ...x, cantidad: Number(e.target.value || 1) } : x))
                      )
                    }
                    className="h-8 w-14 rounded-lg border border-slate-200 bg-white text-center font-mono dark:border-slate-700 dark:bg-slate-900"
                  />
                  <input
                    type="number"
                    step="any"
                    value={it.precio_compra}
                    onChange={(e) =>
                      setPurItems((prev) =>
                        prev.map((x, i) => (i === idx ? { ...x, precio_compra: Number(e.target.value || 0) } : x))
                      )
                    }
                    className="h-8 w-20 rounded-lg border border-slate-200 bg-white text-center font-mono dark:border-slate-700 dark:bg-slate-900"
                  />
                  <button
                    type="button"
                    onClick={() => setPurItems((p) => p.filter((_, i) => i !== idx))}
                    className="text-red-500"
                  >
                    <Trash2 className="h-4 w-4" />
                  </button>
                </div>
              ))}
            </div>

            <div className="rounded-xl border border-slate-200 bg-slate-50 p-3 dark:border-slate-800 dark:bg-slate-950">
              <div className="mb-2 text-xs font-semibold">Impuestos / Fletes Adicionales (+)</div>
              <div className="flex gap-1.5">
                <input
                  type="text"
                  value={purTaxConcept}
                  onChange={(e) => setPurTaxConcept(e.target.value)}
                  className="min-h-[38px] flex-1 rounded-lg border border-slate-200 bg-white px-2.5 text-xs dark:border-slate-700 dark:bg-slate-900"
                />
                <input
                  type="number"
                  step="any"
                  placeholder="$"
                  value={purTaxAmount}
                  onChange={(e) => setPurTaxAmount(e.target.value)}
                  className="min-h-[38px] w-24 rounded-lg border border-slate-200 bg-white px-2.5 font-mono text-xs dark:border-slate-700 dark:bg-slate-900"
                />
                <button
                  type="button"
                  onClick={() => {
                    if (!Number(purTaxAmount)) return;
                    setPurExtraTaxes((p) => [
                      ...p,
                      { concepto: purTaxConcept || 'Impuesto', monto: Number(purTaxAmount) },
                    ]);
                    setPurTaxAmount('');
                  }}
                  className="min-h-[38px] rounded-lg bg-slate-800 px-3 text-xs font-semibold text-white"
                >
                  +
                </button>
              </div>
              {purExtraTaxes.map((t, i) => (
                <div key={i} className="mt-1 flex justify-between text-xs">
                  <span>{t.concepto}</span>
                  <span className="font-mono">+${t.monto.toFixed(2)}</span>
                </div>
              ))}
            </div>

            <div className="flex items-center justify-between border-t border-slate-200 pt-3 dark:border-slate-800">
              <span className="text-sm font-semibold">Total Compra</span>
              <span className="font-mono text-2xl font-bold text-amber-600 tabular-nums dark:text-amber-400">
                $
                {(
                  purItems.reduce((s, i) => s + i.cantidad * i.precio_compra, 0) +
                  purExtraTaxes.reduce((s, t) => s + t.monto, 0)
                ).toFixed(2)}
              </span>
            </div>

            <button
              type="button"
              onClick={async () => {
                if (purItems.length === 0) return;
                const total =
                  purItems.reduce((s, i) => s + i.cantidad * i.precio_compra, 0) +
                  purExtraTaxes.reduce((s, t) => s + t.monto, 0);
                const clientTxId = makeClientTxId('pur');
                const payload = {
                  clientTxId,
                  proveedor: purSupplier || 'General',
                  folio_factura: purFolio,
                  fecha_factura: purInvoiceDate,
                  fecha_entrega: purDeliveryDate,
                  estado: purStatus,
                  metodo_pago: purPayMethod,
                  productos: purItems,
                  total,
                };
                const applyOfflinePurchase = () => {
                  const nowD = new Date();
                  const nextId = Math.max(1000, ...compras.map((c) => Number(c.id || 0))) + 1;
                  const offlinePur: PurchaseRecord = {
                    id: nextId,
                    fecha_registro: `${getTodayPrefix()} (Offline)`,
                    proveedor: purSupplier || 'General',
                    folio_factura: purFolio,
                    fecha_factura: purInvoiceDate,
                    fecha_entrega: purDeliveryDate,
                    estado: purStatus,
                    metodo_pago: purPayMethod,
                    productos: purItems,
                    total,
                    registrado_por: username,
                  };
                  enqueueOfflineOp({
                    clientTxId,
                    companyId: company.id,
                    kind: 'purchase',
                    endpoint: '/api/pos/purchases',
                    method: 'POST',
                    payload,
                    summary: `Compra #${nextId} (${purSupplier || 'General'})`,
                    cliente: purSupplier || 'General',
                    metodoPago: purPayMethod,
                    total,
                    registradoPor: username,
                    createdAtIso: nowD.toISOString(),
                  });
                  onLocalBootstrapUpdate?.((prev) => ({
                    ...prev,
                    compras: [...prev.compras, offlinePur],
                    inventario: prev.inventario.map((prod) => {
                      const bought = purItems
                        .filter((p) => p.codigo === prod.codigo)
                        .reduce((s, p) => s + Number(p.cantidad || 0), 0);
                      return bought > 0
                        ? { ...prod, stock: Number(prod.stock || 0) + bought }
                        : prod;
                    }),
                  }));
                  setPurItems([]);
                  setPurExtraTaxes([]);
                  setPurFolio('');
                  notify('Compra Guardada Offline', 'Stock actualizado localmente; se sincronizará al volver la señal.');
                };

                if (!navigator.onLine) {
                  applyOfflinePurchase();
                  return;
                }

                try {
                  await apiRequest('/api/pos/purchases', {
                    method: 'POST',
                    body: JSON.stringify(payload),
                  });
                  void syncTransactionToCloud({
                    companyId: company.id,
                    clientTxId,
                    kind: 'purchase',
                    folio: purFolio,
                    cliente: purSupplier || 'General',
                    metodoPago: purPayMethod,
                    total,
                    concepto: `Compra a ${purSupplier || 'General'}`,
                    registradoPor: username,
                    status: 'synced',
                  });
                  setPurItems([]);
                  setPurExtraTaxes([]);
                  setPurFolio('');
                  notify('Compra Registrada', 'Inventario actualizado.');
                } catch (err) {
                  if (isOfflineNetworkError(err)) {
                    applyOfflinePurchase();
                  } else {
                    notify('Error', (err as Error).message);
                  }
                }
              }}
              className="min-h-[44px] w-full rounded-xl bg-amber-600 text-sm font-semibold text-white hover:bg-amber-700"
            >
              Guardar Compra y Sumar Stock
            </button>
          </div>
        </div>
      )}

      {/* ==========================================
          9. ESTADÍSTICAS ANALÍTICAS (SVG CHARTS)
          ========================================== */}
      {activeTab === 'estadisticas' && (
        <div className="space-y-5">
          <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-slate-200 bg-white p-4 dark:border-slate-800 dark:bg-slate-900">
            <h2 className="text-base font-bold text-slate-900 dark:text-white">Rendimiento Comercial</h2>
            <div className="flex gap-2">
              {(['Local', 'Linea', 'Compras'] as const).map((m) => (
                <button
                  key={m}
                  type="button"
                  onClick={() => setStatMode(m)}
                  className={`min-h-[40px] rounded-xl px-4 text-xs font-semibold ${
                    statMode === m
                      ? 'bg-blue-600 text-white'
                      : 'bg-slate-100 text-slate-700 dark:bg-slate-800 dark:text-slate-300'
                  }`}
                >
                  {m === 'Linea' ? 'En Línea' : m}
                </button>
              ))}
            </div>
          </div>

          <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
            <div className="rounded-2xl border border-slate-200 bg-white p-5 dark:border-slate-800 dark:bg-slate-900">
              <div className="text-xs text-slate-500">Total Hoy ({statMode})</div>
              <div className="mt-1 font-mono text-2xl font-bold text-emerald-600 tabular-nums dark:text-emerald-400">
                ${analyticsData.sumHoy.toFixed(2)}
              </div>
            </div>
            <div className="rounded-2xl border border-slate-200 bg-white p-5 dark:border-slate-800 dark:bg-slate-900">
              <div className="text-xs text-slate-500">Acumulado del Mes</div>
              <div className="mt-1 font-mono text-2xl font-bold text-blue-600 tabular-nums dark:text-blue-400">
                ${analyticsData.sumMes.toFixed(2)}
              </div>
            </div>
            <div className="rounded-2xl border border-slate-200 bg-white p-5 dark:border-slate-800 dark:bg-slate-900">
              <div className="text-xs text-slate-500">Acumulado del Año</div>
              <div className="mt-1 font-mono text-2xl font-bold text-slate-900 tabular-nums dark:text-white">
                ${analyticsData.sumAnio.toFixed(2)}
              </div>
            </div>
          </div>

          <div className="grid grid-cols-2 gap-4 lg:grid-cols-4">
            <div className="rounded-2xl border border-slate-200 bg-white p-4 dark:border-slate-800 dark:bg-slate-900">
              <div className="text-[11px] text-slate-500">Ticket Promedio</div>
              <div className="mt-1 font-mono text-lg font-bold tabular-nums">${analyticsData.avgTicket.toFixed(2)}</div>
            </div>
            <div className="rounded-2xl border border-slate-200 bg-white p-4 dark:border-slate-800 dark:bg-slate-900">
              <div className="text-[11px] text-slate-500">Operaciones (Mes)</div>
              <div className="mt-1 font-mono text-lg font-bold tabular-nums">{analyticsData.txCount}</div>
            </div>
            <div className="rounded-2xl border border-slate-200 bg-white p-4 dark:border-slate-800 dark:bg-slate-900">
              <div className="text-[11px] text-slate-500">Utilidad Neta Est.</div>
              <div className="mt-1 font-mono text-lg font-bold text-emerald-600 tabular-nums dark:text-emerald-400">
                ${analyticsData.profitMes.toFixed(2)}
              </div>
            </div>
            <div className="rounded-2xl border border-slate-200 bg-white p-4 dark:border-slate-800 dark:bg-slate-900">
              <div className="text-[11px] text-slate-500">Producto Estrella</div>
              <div className="mt-1 truncate text-sm font-bold text-amber-600 dark:text-amber-400">
                {analyticsData.topProduct}
              </div>
            </div>
          </div>

          <div className="grid grid-cols-1 gap-5 lg:grid-cols-12">
            {/* Cumulative Hourly SVG Line Chart */}
            <div className="rounded-2xl border border-slate-200 bg-white p-5 dark:border-slate-800 dark:bg-slate-900 lg:col-span-8">
              <h3 className="mb-3 text-sm font-bold text-slate-900 dark:text-white">
                Curva Acumulada por Hora (Últimos 3 días activos)
              </h3>
              {analyticsData.daySeries.length === 0 ? (
                <p className="py-12 text-center text-xs text-slate-500">Sin datos suficientes para graficar.</p>
              ) : (
                <div className="space-y-3">
                  <svg viewBox="0 0 600 220" className="h-56 w-full overflow-visible">
                    {[0, 0.25, 0.5, 0.75, 1].map((t) => {
                      const y = 190 - t * 165;
                      return (
                        <g key={t}>
                          <line x1="45" y1={y} x2="585" y2={y} stroke="currentColor" className="text-slate-200 dark:text-slate-800" strokeDasharray="3 3" />
                          <text x="0" y={y + 4} className="fill-slate-400 font-mono text-[10px]">
                            ${Math.round(analyticsData.maxSeriesVal * t)}
                          </text>
                        </g>
                      );
                    })}
                    {analyticsData.hours.map((h, i) => (
                      <text
                        key={h}
                        x={50 + (i / (analyticsData.hours.length - 1)) * 530}
                        y="212"
                        textAnchor="middle"
                        className="fill-slate-400 font-mono text-[10px]"
                      >
                        {h}h
                      </text>
                    ))}
                    {analyticsData.daySeries.map((series, sIdx) => {
                      const colors = ['#2563eb', '#10b981', '#f59e0b'];
                      const color = colors[sIdx % colors.length];
                      const pts = series.points
                        .map((val, idx) => {
                          const x = 50 + (idx / (series.points.length - 1)) * 530;
                          const y = 190 - (val / analyticsData.maxSeriesVal) * 165;
                          return `${x},${y}`;
                        })
                        .join(' ');
                      return (
                        <polyline
                          key={series.date}
                          fill="none"
                          stroke={color}
                          strokeWidth="2.5"
                          strokeLinecap="round"
                          strokeLinejoin="round"
                          points={pts}
                        />
                      );
                    })}
                  </svg>
                  <div className="flex flex-wrap gap-4 text-xs">
                    {analyticsData.daySeries.map((s, i) => {
                      const colors = ['bg-blue-600', 'bg-emerald-500', 'bg-amber-500'];
                      return (
                        <span key={s.date} className="inline-flex items-center gap-1.5 font-mono text-slate-600 dark:text-slate-300">
                          <span className={`h-2.5 w-2.5 rounded-full ${colors[i % 3]}`} />
                          {s.date}
                        </span>
                      );
                    })}
                  </div>
                </div>
              )}
            </div>

            {/* Payment Method Breakdown */}
            <div className="rounded-2xl border border-slate-200 bg-white p-5 dark:border-slate-800 dark:bg-slate-900 lg:col-span-4">
              <h3 className="mb-3 text-sm font-bold text-slate-900 dark:text-white">Desglose por Método</h3>
              {analyticsData.methodList.length === 0 ? (
                <p className="py-12 text-center text-xs text-slate-500">Sin movimientos este mes.</p>
              ) : (
                <div className="space-y-3">
                  {analyticsData.methodList.map(([method, amount]) => {
                    const pct = analyticsData.sumMes > 0 ? Math.round((amount / analyticsData.sumMes) * 100) : 0;
                    return (
                      <div key={method} className="space-y-1">
                        <div className="flex justify-between text-xs">
                          <span className="font-medium text-slate-700 dark:text-slate-300">{method}</span>
                          <span className="font-mono font-bold tabular-nums">
                            ${amount.toFixed(2)} ({pct}%)
                          </span>
                        </div>
                        <div className="h-2 overflow-hidden rounded-full bg-slate-100 dark:bg-slate-800">
                          <div className="h-full bg-blue-600" style={{ width: `${pct}%` }} />
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          </div>
        </div>
      )}

      {/* ==========================================
          MODALS
          ========================================== */}
      {quickItemOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4 backdrop-blur-sm">
          <div className="w-full max-w-sm rounded-2xl border border-slate-200 bg-white p-5 shadow-xl dark:border-slate-800 dark:bg-slate-900">
            <h3 className="mb-3 text-base font-bold">Artículo Rápido (Sin Catálogo)</h3>
            <div className="space-y-3">
              <input
                type="text"
                placeholder="Descripción *"
                value={quickDesc}
                onChange={(e) => setQuickDesc(e.target.value)}
                className="min-h-[44px] w-full rounded-xl border border-slate-200 bg-slate-50 px-3 text-sm dark:border-slate-700 dark:bg-slate-950"
              />
              <div className="grid grid-cols-2 gap-2">
                <input
                  type="number"
                  step="any"
                  placeholder="Precio Unitario *"
                  value={quickPrice}
                  onChange={(e) => setQuickPrice(e.target.value)}
                  className="min-h-[44px] rounded-xl border border-slate-200 bg-slate-50 px-3 font-mono text-sm dark:border-slate-700 dark:bg-slate-950"
                />
                <input
                  type="number"
                  step="any"
                  placeholder="Cantidad"
                  value={quickQty}
                  onChange={(e) => setQuickQty(e.target.value)}
                  className="min-h-[44px] rounded-xl border border-slate-200 bg-slate-50 px-3 font-mono text-sm dark:border-slate-700 dark:bg-slate-950"
                />
              </div>
              <div className="flex gap-2">
                <button
                  type="button"
                  onClick={() => setQuickItemOpen(false)}
                  className="min-h-[44px] flex-1 rounded-xl border border-slate-200 text-sm dark:border-slate-700"
                >
                  Cancelar
                </button>
                <button
                  type="button"
                  onClick={() => {
                    if (!quickDesc.trim() || !Number(quickPrice)) return;
                    setCart((prev) => [
                      ...prev,
                      {
                        codigo: `RAP-${Date.now().toString().slice(-5)}`,
                        descripcion: quickDesc.trim(),
                        cantidad: Number(quickQty || 1),
                        precio_venta: Number(quickPrice),
                        precio_compra: 0,
                      },
                    ]);
                    setQuickDesc('');
                    setQuickPrice('');
                    setQuickQty('1');
                    setQuickItemOpen(false);
                  }}
                  className="min-h-[44px] flex-1 rounded-xl bg-blue-600 text-sm font-semibold text-white"
                >
                  Agregar
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {galleryPhotos && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4">
          <div className="w-full max-w-lg rounded-2xl bg-white p-5 dark:bg-slate-900">
            <div className="mb-3 flex items-center justify-between">
              <h3 className="font-bold">{galleryPhotos.title}</h3>
              <button type="button" onClick={() => setGalleryPhotos(null)}>
                <X className="h-5 w-5" />
              </button>
            </div>
            <div className="grid grid-cols-2 gap-3">
              {galleryPhotos.photos.map((ph) => (
                <img
                  key={ph}
                  src={buildUploadUrl(company.id, ph)}
                  alt={galleryPhotos.title}
                  className="h-44 w-full rounded-xl object-cover"
                />
              ))}
            </div>
          </div>
        </div>
      )}

      {catFormOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4 backdrop-blur-sm">
          <form
            onSubmit={saveProduct}
            className="max-h-[90vh] w-full max-w-3xl overflow-y-auto rounded-2xl border border-slate-200 bg-white p-6 shadow-xl dark:border-slate-800 dark:bg-slate-900"
          >
            <div className="mb-4 flex items-center justify-between">
              <h3 className="text-lg font-bold">Ficha de Producto</h3>
              <button type="button" onClick={() => setCatFormOpen(false)}>
                <X className="h-5 w-5" />
              </button>
            </div>

            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <input
                type="text"
                required
                placeholder="Código Principal *"
                value={pCode}
                onChange={(e) => setPCode(e.target.value)}
                className="min-h-[44px] rounded-xl border border-slate-200 bg-slate-50 px-3 font-mono text-sm dark:border-slate-700 dark:bg-slate-950"
              />
              <input
                type="text"
                required
                placeholder="Descripción *"
                value={pDesc}
                onChange={(e) => setPDesc(e.target.value)}
                className="min-h-[44px] rounded-xl border border-slate-200 bg-slate-50 px-3 text-sm dark:border-slate-700 dark:bg-slate-950"
              />
              <input
                type="text"
                placeholder="Departamento"
                value={pDept}
                onChange={(e) => setPDept(e.target.value)}
                className="min-h-[44px] rounded-xl border border-slate-200 bg-slate-50 px-3 text-sm dark:border-slate-700 dark:bg-slate-950"
              />
              <input
                type="text"
                placeholder="Categoría"
                value={pCategory}
                onChange={(e) => setPCategory(e.target.value)}
                className="min-h-[44px] rounded-xl border border-slate-200 bg-slate-50 px-3 text-sm dark:border-slate-700 dark:bg-slate-950"
              />
              <select
                value={pUnit}
                onChange={(e) => setPUnit(e.target.value)}
                className="min-h-[44px] rounded-xl border border-slate-200 bg-slate-50 px-3 text-sm dark:border-slate-700 dark:bg-slate-950"
              >
                <option value="PZA">PZA</option>
                <option value="KG">KG</option>
                <option value="LT">LT</option>
                <option value="CAJA">CAJA</option>
                <option value="SERV">SERVICIO</option>
              </select>
              <input
                type="number"
                step="any"
                placeholder="Stock Inicial"
                value={pStock}
                onChange={(e) => setPStock(e.target.value)}
                className="min-h-[44px] rounded-xl border border-slate-200 bg-slate-50 px-3 font-mono text-sm dark:border-slate-700 dark:bg-slate-950"
              />
            </div>

            <div className="mt-3 flex flex-wrap items-center gap-4">
              <label className="flex items-center gap-2 text-xs font-medium">
                <input
                  type="checkbox"
                  checked={pTrackStock}
                  onChange={(e) => setPTrackStock(e.target.checked)}
                />
                Controlar Inventario (Stock)
              </label>
              <div className="flex items-center gap-2">
                <input
                  type="text"
                  placeholder="Código alterno"
                  value={pNewAltCode}
                  onChange={(e) => setPNewAltCode(e.target.value)}
                  className="h-9 rounded-lg border border-slate-200 bg-slate-50 px-2.5 font-mono text-xs dark:border-slate-700 dark:bg-slate-950"
                />
                <button
                  type="button"
                  onClick={() => {
                    if (!pNewAltCode.trim()) return;
                    setPAltCodes((prev) => Array.from(new Set([...prev, pNewAltCode.trim()])));
                    setPNewAltCode('');
                  }}
                  className="h-9 rounded-lg bg-slate-800 px-3 text-xs font-semibold text-white"
                >
                  + Código
                </button>
                {pAltCodes.map((c) => (
                  <span key={c} className="font-mono text-xs text-slate-500">
                    {c}{' '}
                    <button
                      type="button"
                      onClick={() => setPAltCodes((prev) => prev.filter((x) => x !== c))}
                      className="text-red-500"
                    >
                      ×
                    </button>
                  </span>
                ))}
              </div>
            </div>

            {/* Photos up to 5 */}
            <div className="mt-3 rounded-xl border border-slate-200 p-3 dark:border-slate-800">
              <div className="mb-2 flex items-center justify-between text-xs font-semibold">
                <span>Fotos del Artículo ({pPhotos.length}/5)</span>
                {pPhotos.length < 5 && (
                  <label className="cursor-pointer rounded-lg bg-blue-600/10 px-2.5 py-1 text-blue-600">
                    {uploadingPhoto ? 'Subiendo...' : '+ Subir Foto'}
                    <input type="file" accept="image/*" className="hidden" onChange={handleUploadProductPhoto} />
                  </label>
                )}
              </div>
              <div className="flex flex-wrap gap-2">
                {pPhotos.map((ph) => (
                  <div key={ph} className="relative h-16 w-16 overflow-hidden rounded-lg border">
                    <img src={buildUploadUrl(company.id, ph)} alt="" className="h-full w-full object-cover" />
                    <button
                      type="button"
                      onClick={() => setPPhotos((prev) => prev.filter((x) => x !== ph))}
                      className="absolute right-0.5 top-0.5 rounded bg-black/70 px-1 text-[10px] text-white"
                    >
                      ×
                    </button>
                  </div>
                ))}
              </div>
            </div>

            {/* Cost & Tax + Supplier Costs */}
            <div className="mt-3 grid grid-cols-2 gap-3">
              <div>
                <label className="mb-1 block text-xs font-medium text-slate-500">Costo Neto ($)</label>
                <input
                  type="number"
                  step="any"
                  value={pCostNet}
                  onChange={(e) => applyTaxOrCostAll(e.target.value, pTaxPct)}
                  className="min-h-[42px] w-full rounded-xl border border-slate-200 bg-slate-50 px-3 font-mono text-sm dark:border-slate-700 dark:bg-slate-950"
                />
              </div>
              <div>
                <label className="mb-1 block text-xs font-medium text-slate-500">Impuesto (%)</label>
                <input
                  type="number"
                  step="any"
                  value={pTaxPct}
                  onChange={(e) => applyTaxOrCostAll(pCostNet, e.target.value)}
                  className="min-h-[42px] w-full rounded-xl border border-slate-200 bg-slate-50 px-3 font-mono text-sm dark:border-slate-700 dark:bg-slate-950"
                />
              </div>
            </div>

            <div className="mt-3 rounded-xl border border-slate-200 p-3 dark:border-slate-800">
              <div className="mb-2 text-xs font-semibold">Costos por Proveedor</div>
              <div className="flex flex-wrap gap-2">
                <select
                  value={pSupName}
                  onChange={(e) => setPSupName(e.target.value)}
                  className="h-9 flex-1 rounded-lg border border-slate-200 bg-slate-50 px-2 text-xs dark:border-slate-700 dark:bg-slate-950"
                >
                  <option value="">Selecciona proveedor</option>
                  {proveedores.map((s) => (
                    <option key={s.nombre} value={s.nombre}>
                      {s.nombre}
                    </option>
                  ))}
                </select>
                <input
                  type="number"
                  step="any"
                  placeholder="Costo S/Imp"
                  value={pSupCostNoTax}
                  onChange={(e) => setPSupCostNoTax(e.target.value)}
                  className="h-9 w-28 rounded-lg border border-slate-200 bg-slate-50 px-2 font-mono text-xs dark:border-slate-700 dark:bg-slate-950"
                />
                <button
                  type="button"
                  onClick={() => {
                    if (!pSupName || !Number(pSupCostNoTax)) return;
                    const noTax = Number(pSupCostNoTax);
                    const wTax = Number((noTax * (1 + Number(pTaxPct || 0) / 100)).toFixed(2));
                    setPSupCosts((prev) => [
                      ...prev,
                      { prov: pSupName, costo_sin_impuesto: noTax, costo_con_impuesto: wTax },
                    ]);
                    setPSupCostNoTax('');
                  }}
                  className="h-9 rounded-lg bg-slate-800 px-3 text-xs text-white"
                >
                  + Agregar
                </button>
              </div>
              {pSupCosts.map((sc, idx) => (
                <div key={idx} className="mt-1.5 flex justify-between text-xs">
                  <span>{sc.prov}</span>
                  <span className="font-mono">
                    S/I: ${sc.costo_sin_impuesto} · C/I: ${sc.costo_con_impuesto}
                  </span>
                </div>
              ))}
            </div>

            {/* 4 Bidirectional Price Lists */}
            <div className="mt-3 space-y-2 rounded-xl border border-slate-200 p-3 dark:border-slate-800">
              <div className="text-xs font-semibold">4 Listas de Precios (Cálculo Bidireccional)</div>
              {[0, 1, 2, 3].map((idx) => (
                <div key={idx} className="grid grid-cols-4 items-center gap-2 text-xs">
                  <span className="font-semibold">Lista {idx + 1}</span>
                  <input
                    type="number"
                    step="any"
                    value={pUtils[idx]}
                    onChange={(e) => recalcFromUtil(idx, e.target.value)}
                    placeholder="Util %"
                    className="h-9 rounded-lg border border-slate-200 bg-slate-50 px-2 font-mono dark:border-slate-700 dark:bg-slate-950"
                    title="Utilidad %"
                  />
                  <input
                    type="number"
                    step="any"
                    value={pPricesNoTax[idx]}
                    onChange={(e) => recalcFromNoTax(idx, e.target.value)}
                    placeholder="S/Imp"
                    className="h-9 rounded-lg border border-slate-200 bg-slate-50 px-2 font-mono dark:border-slate-700 dark:bg-slate-950"
                    title="Precio S/Imp"
                  />
                  <input
                    type="number"
                    step="any"
                    value={pPricesWithTax[idx]}
                    onChange={(e) => recalcFromWithTax(idx, e.target.value)}
                    placeholder="C/Imp"
                    className="h-9 rounded-lg border border-emerald-500/40 bg-emerald-50 px-2 font-mono font-bold dark:bg-emerald-950/30"
                    title="Precio Final C/Imp"
                  />
                </div>
              ))}
            </div>

            <div className="mt-5 flex gap-2">
              <button
                type="button"
                onClick={() => setCatFormOpen(false)}
                className="min-h-[44px] flex-1 rounded-xl border border-slate-200 text-sm dark:border-slate-700"
              >
                Cancelar
              </button>
              <button
                type="submit"
                className="min-h-[44px] flex-1 rounded-xl bg-blue-600 text-sm font-semibold text-white hover:bg-blue-700"
              >
                Guardar Artículo
              </button>
            </div>
          </form>
        </div>
      )}

      {cliFormOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4 backdrop-blur-sm">
          <form
            onSubmit={saveClient}
            className="max-h-[90vh] w-full max-w-lg overflow-y-auto rounded-2xl border border-slate-200 bg-white p-6 shadow-xl dark:border-slate-800 dark:bg-slate-900"
          >
            <h3 className="mb-4 text-lg font-bold">Ficha de Cliente</h3>
            <div className="space-y-3">
              <div className="grid grid-cols-2 gap-2">
                <input
                  type="text"
                  required
                  placeholder="Clave / RFC *"
                  value={cClave}
                  onChange={(e) => setCClave(e.target.value)}
                  className="min-h-[44px] rounded-xl border border-slate-200 bg-slate-50 px-3 text-sm dark:border-slate-700 dark:bg-slate-950"
                />
                <input
                  type="text"
                  required
                  placeholder="Nombre o Razón Social *"
                  value={cNombre}
                  onChange={(e) => setCNombre(e.target.value)}
                  className="min-h-[44px] rounded-xl border border-slate-200 bg-slate-50 px-3 text-sm dark:border-slate-700 dark:bg-slate-950"
                />
              </div>
              <div className="grid grid-cols-2 gap-2">
                <input
                  type="text"
                  placeholder="Alias"
                  value={cAlias}
                  onChange={(e) => setCAlias(e.target.value)}
                  className="min-h-[44px] rounded-xl border border-slate-200 bg-slate-50 px-3 text-sm dark:border-slate-700 dark:bg-slate-950"
                />
                <select
                  value={cPriceNum}
                  onChange={(e) => setCPriceNum(e.target.value)}
                  className="min-h-[44px] rounded-xl border border-slate-200 bg-slate-50 px-3 text-sm dark:border-slate-700 dark:bg-slate-950"
                >
                  <option value="1">Lista de Precio 1</option>
                  <option value="2">Lista de Precio 2</option>
                  <option value="3">Lista de Precio 3</option>
                  <option value="4">Lista de Precio 4</option>
                </select>
              </div>
              <div>
                <div className="mb-1 flex justify-between text-xs font-medium">
                  <span>Correos Gmail</span>
                  <button
                    type="button"
                    onClick={() => setCEmails((p) => [...p, ''])}
                    className="text-blue-600"
                  >
                    + Añadir correo
                  </button>
                </div>
                {cEmails.map((em, idx) => (
                  <input
                    key={idx}
                    type="email"
                    placeholder="cliente@gmail.com"
                    value={em}
                    onChange={(e) =>
                      setCEmails((prev) => prev.map((v, i) => (i === idx ? e.target.value : v)))
                    }
                    className="mb-1.5 min-h-[40px] w-full rounded-xl border border-slate-200 bg-slate-50 px-3 text-sm dark:border-slate-700 dark:bg-slate-950"
                  />
                ))}
              </div>
              <div>
                <div className="mb-1 flex justify-between text-xs font-medium">
                  <span>Teléfonos</span>
                  <button
                    type="button"
                    onClick={() => setCPhones((p) => [...p, ''])}
                    className="text-blue-600"
                  >
                    + Añadir teléfono
                  </button>
                </div>
                {cPhones.map((ph, idx) => (
                  <input
                    key={idx}
                    type="text"
                    placeholder="Teléfono"
                    value={ph}
                    onChange={(e) =>
                      setCPhones((prev) => prev.map((v, i) => (i === idx ? e.target.value : v)))
                    }
                    className="mb-1.5 min-h-[40px] w-full rounded-xl border border-slate-200 bg-slate-50 px-3 text-sm dark:border-slate-700 dark:bg-slate-950"
                  />
                ))}
              </div>
              <input
                type="text"
                placeholder="Domicilio"
                value={cAddress}
                onChange={(e) => setCAddress(e.target.value)}
                className="min-h-[44px] w-full rounded-xl border border-slate-200 bg-slate-50 px-3 text-sm dark:border-slate-700 dark:bg-slate-950"
              />
              <div className="grid grid-cols-2 gap-2">
                <input
                  type="number"
                  placeholder="Límite Crédito ($)"
                  value={cCreditLimit}
                  onChange={(e) => setCCreditLimit(e.target.value)}
                  className="min-h-[44px] rounded-xl border border-slate-200 bg-slate-50 px-3 font-mono text-sm dark:border-slate-700 dark:bg-slate-950"
                />
                <input
                  type="number"
                  placeholder="Días Crédito"
                  value={cCreditDays}
                  onChange={(e) => setCCreditDays(e.target.value)}
                  className="min-h-[44px] rounded-xl border border-slate-200 bg-slate-50 px-3 font-mono text-sm dark:border-slate-700 dark:bg-slate-950"
                />
              </div>
            </div>
            <div className="mt-5 flex gap-2">
              <button
                type="button"
                onClick={() => setCliFormOpen(false)}
                className="min-h-[44px] flex-1 rounded-xl border border-slate-200 text-sm dark:border-slate-700"
              >
                Cancelar
              </button>
              <button type="submit" className="min-h-[44px] flex-1 rounded-xl bg-blue-600 text-sm font-semibold text-white">
                Guardar Cliente
              </button>
            </div>
          </form>
        </div>
      )}

      {ledgerClient && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4 backdrop-blur-sm">
          <div className="w-full max-w-lg rounded-2xl border border-slate-200 bg-white p-6 shadow-xl dark:border-slate-800 dark:bg-slate-900">
            <div className="mb-3 flex items-center justify-between">
              <div>
                <h3 className="font-bold">{ledgerClient.nombre}</h3>
                <p className="font-mono text-xs text-slate-500">
                  Adeudo actual: ${getClientDebt(ledgerClient.nombre).toFixed(2)}
                </p>
              </div>
              <button type="button" onClick={() => setLedgerClient(null)}>
                <X className="h-5 w-5" />
              </button>
            </div>
            <form onSubmit={registerClientAbono} className="mb-4 flex flex-wrap gap-2">
              <input
                type="number"
                step="any"
                required
                placeholder="Monto Abono"
                value={abonoMonto}
                onChange={(e) => setAbonoMonto(e.target.value)}
                className="min-h-[42px] w-32 rounded-xl border border-slate-200 bg-slate-50 px-3 font-mono text-sm dark:border-slate-700 dark:bg-slate-950"
              />
              <select
                value={abonoMetodo}
                onChange={(e) => setAbonoMetodo(e.target.value)}
                className="min-h-[42px] rounded-xl border border-slate-200 bg-slate-50 px-3 text-xs dark:border-slate-700 dark:bg-slate-950"
              >
                <option value="Efectivo">Efectivo</option>
                <option value="Transferencia">Transferencia</option>
                <option value="Tarjeta">Tarjeta</option>
              </select>
              <button type="submit" className="min-h-[42px] flex-1 rounded-xl bg-emerald-600 px-3 text-xs font-semibold text-white">
                Registrar Abono
              </button>
            </form>
            <div className="max-h-60 space-y-2 overflow-y-auto">
              {cuentasClientes
                .filter((c) => c.cliente === ledgerClient.nombre)
                .reverse()
                .map((m) => (
                  <div
                    key={m.id}
                    className="flex justify-between rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 text-xs dark:border-slate-800 dark:bg-slate-950"
                  >
                    <div>
                      <div className="font-semibold">{m.concepto}</div>
                      <div className="text-[11px] text-slate-500">{m.fecha_hora}</div>
                    </div>
                    <span className={`font-mono font-bold ${m.tipo === 'Cargo' ? 'text-red-600' : 'text-emerald-600'}`}>
                      {m.tipo === 'Cargo' ? '+' : '-'}${m.monto.toFixed(2)}
                    </span>
                  </div>
                ))}
            </div>
          </div>
        </div>
      )}

      {supFormOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4 backdrop-blur-sm">
          <form
            onSubmit={async (e) => {
              e.preventDefault();
              await apiRequest('/api/pos/suppliers', {
                method: 'POST',
                body: JSON.stringify({
                  nombre: sNombre.trim(),
                  alias: sAlias.trim(),
                  logo: sLogo,
                  telefonos: sPhones.filter(Boolean),
                  correos: sEmails.filter(Boolean),
                  domicilio: sAddress.trim(),
                  comentario: sComment.trim(),
                }),
              });
              setSupFormOpen(false);
              notify('Proveedor Guardado', sNombre);
            }}
            className="w-full max-w-md space-y-3 rounded-2xl border border-slate-200 bg-white p-6 shadow-xl dark:border-slate-800 dark:bg-slate-900"
          >
            <h3 className="text-lg font-bold">Proveedor</h3>
            <input
              type="text"
              required
              placeholder="Razón Social *"
              value={sNombre}
              onChange={(e) => setSNombre(e.target.value)}
              className="min-h-[44px] w-full rounded-xl border border-slate-200 bg-slate-50 px-3 text-sm dark:border-slate-700 dark:bg-slate-950"
            />
            <input
              type="text"
              placeholder="Alias"
              value={sAlias}
              onChange={(e) => setSAlias(e.target.value)}
              className="min-h-[44px] w-full rounded-xl border border-slate-200 bg-slate-50 px-3 text-sm dark:border-slate-700 dark:bg-slate-950"
            />
            <input
              type="email"
              placeholder="Correo Gmail"
              value={sEmails[0] || ''}
              onChange={(e) => setSEmails([e.target.value])}
              className="min-h-[44px] w-full rounded-xl border border-slate-200 bg-slate-50 px-3 text-sm dark:border-slate-700 dark:bg-slate-950"
            />
            <input
              type="text"
              placeholder="Teléfono"
              value={sPhones[0] || ''}
              onChange={(e) => setSPhones([e.target.value])}
              className="min-h-[44px] w-full rounded-xl border border-slate-200 bg-slate-50 px-3 text-sm dark:border-slate-700 dark:bg-slate-950"
            />
            <input
              type="text"
              placeholder="Domicilio"
              value={sAddress}
              onChange={(e) => setSAddress(e.target.value)}
              className="min-h-[44px] w-full rounded-xl border border-slate-200 bg-slate-50 px-3 text-sm dark:border-slate-700 dark:bg-slate-950"
            />
            <label className="block text-xs font-medium text-blue-600 cursor-pointer">
              {sLogo ? 'Logo cargado (clic para cambiar)' : 'Subir Logo del Proveedor'}
              <input
                type="file"
                accept="image/*"
                className="hidden"
                onChange={async (ev) => {
                  const f = ev.target.files?.[0];
                  if (!f) return;
                  const up = await uploadFile(f);
                  setSLogo(up.filename);
                }}
              />
            </label>
            <div className="flex gap-2 pt-2">
              <button
                type="button"
                onClick={() => setSupFormOpen(false)}
                className="min-h-[44px] flex-1 rounded-xl border border-slate-200 text-sm dark:border-slate-700"
              >
                Cancelar
              </button>
              <button type="submit" className="min-h-[44px] flex-1 rounded-xl bg-blue-600 text-sm font-semibold text-white">
                Guardar
              </button>
            </div>
          </form>
        </div>
      )}

      {detailSale && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4 backdrop-blur-sm">
          <div className="max-h-[90vh] w-full max-w-xl overflow-y-auto rounded-2xl border border-slate-200 bg-white p-6 shadow-xl dark:border-slate-800 dark:bg-slate-900">
            <div className="mb-3 flex items-center justify-between">
              <h3 className="font-mono text-lg font-bold">Ticket #{detailSale.id}</h3>
              <button type="button" onClick={() => setDetailSale(null)}>
                <X className="h-5 w-5" />
              </button>
            </div>
            <p className="mb-3 text-xs text-slate-500">
              Cliente: {detailSale.cliente} · {detailSale.metodo_pago} · {detailSale.fecha_registro}
            </p>
            <div className="space-y-2">
              {detailSale.productos.map((line) => {
                const maxRet = Math.max(0, line.cantidad - (line.devuelta || 0));
                return (
                  <div
                    key={line.codigo}
                    className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-slate-200 bg-slate-50 p-3 text-xs dark:border-slate-800 dark:bg-slate-950"
                  >
                    <div className="min-w-0 flex-1">
                      <div className="font-semibold">{line.descripcion}</div>
                      <div className="font-mono text-slate-500">
                        Cant: {line.cantidad} · Devuelta: {line.devuelta || 0} · ${(line.precio_venta * line.cantidad).toFixed(2)}
                      </div>
                    </div>
                    {maxRet > 0 && (
                      <div className="flex items-center gap-1.5">
                        <span className="text-[11px] text-slate-500">Devolver:</span>
                        <input
                          type="number"
                          min="0"
                          max={maxRet}
                          step="any"
                          value={returnQuantities[line.codigo] || 0}
                          onChange={(e) =>
                            setReturnQuantities((p) => ({
                              ...p,
                              [line.codigo]: Math.min(maxRet, Math.max(0, Number(e.target.value || 0))),
                            }))
                          }
                          className="h-8 w-16 rounded-lg border border-slate-200 bg-white text-center font-mono dark:border-slate-700 dark:bg-slate-900"
                        />
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
            <div className="mt-4 flex flex-wrap gap-2">
              <button
                type="button"
                onClick={() => {
                  setPrintedSale(detailSale);
                  setDetailSale(null);
                }}
                className="inline-flex min-h-[44px] flex-1 items-center justify-center gap-2 rounded-xl border border-slate-200 text-xs font-semibold dark:border-slate-700"
              >
                <Printer className="h-4 w-4" />
                <span>Reimprimir Ticket</span>
              </button>
              {!detailSale.devuelta_totalmente && (
                <button
                  type="button"
                  onClick={submitReturn}
                  className="inline-flex min-h-[44px] flex-1 items-center justify-center gap-2 rounded-xl bg-red-600 text-xs font-semibold text-white hover:bg-red-700"
                >
                  <RotateCcw className="h-4 w-4" />
                  <span>Procesar Devolución</span>
                </button>
              )}
            </div>
          </div>
        </div>
      )}

      {quickQuoteOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4 backdrop-blur-sm">
          <div className="w-full max-w-md space-y-3 rounded-2xl border border-slate-200 bg-white p-5 shadow-xl dark:border-slate-800 dark:bg-slate-900">
            <h3 className="font-bold">Partida Libre con Impuestos Dinámicos</h3>
            <input
              type="text"
              placeholder="Descripción *"
              value={qqDesc}
              onChange={(e) => setQqDesc(e.target.value)}
              className="min-h-[42px] w-full rounded-xl border border-slate-200 bg-slate-50 px-3 text-sm dark:border-slate-700 dark:bg-slate-950"
            />
            <div className="grid grid-cols-2 gap-2">
              <input
                type="number"
                placeholder="Cantidad"
                value={qqQty}
                onChange={(e) => setQqQty(e.target.value)}
                className="min-h-[42px] rounded-xl border border-slate-200 bg-slate-50 px-3 font-mono text-sm dark:border-slate-700 dark:bg-slate-950"
              />
              <input
                type="number"
                step="any"
                placeholder="Precio Base S/Imp"
                value={qqBasePrice}
                onChange={(e) => setQqBasePrice(e.target.value)}
                className="min-h-[42px] rounded-xl border border-slate-200 bg-slate-50 px-3 font-mono text-sm dark:border-slate-700 dark:bg-slate-950"
              />
            </div>
            <div className="space-y-1.5">
              <div className="flex justify-between text-xs font-semibold">
                <span>Impuestos Aplicables</span>
                <button
                  type="button"
                  onClick={() => setQqTaxes((p) => [...p, { nombre: 'IEPS', pct: 8 }])}
                  className="text-blue-600"
                >
                  + Impuesto
                </button>
              </div>
              {qqTaxes.map((t, i) => (
                <div key={i} className="flex gap-2">
                  <input
                    type="text"
                    value={t.nombre}
                    onChange={(e) =>
                      setQqTaxes((p) => p.map((x, idx) => (idx === i ? { ...x, nombre: e.target.value } : x)))
                    }
                    className="h-9 flex-1 rounded-lg border border-slate-200 bg-slate-50 px-2 text-xs dark:border-slate-700 dark:bg-slate-950"
                  />
                  <input
                    type="number"
                    value={t.pct}
                    onChange={(e) =>
                      setQqTaxes((p) => p.map((x, idx) => (idx === i ? { ...x, pct: Number(e.target.value || 0) } : x)))
                    }
                    className="h-9 w-20 rounded-lg border border-slate-200 bg-slate-50 px-2 font-mono text-xs dark:border-slate-700 dark:bg-slate-950"
                  />
                </div>
              ))}
            </div>
            <div className="flex gap-2 pt-2">
              <button
                type="button"
                onClick={() => setQuickQuoteOpen(false)}
                className="min-h-[42px] flex-1 rounded-xl border border-slate-200 text-sm dark:border-slate-700"
              >
                Cancelar
              </button>
              <button
                type="button"
                onClick={() => {
                  const base = Number(qqBasePrice || 0);
                  const totalPct = qqTaxes.reduce((s, t) => s + t.pct, 0);
                  const finalUnit = Number((base * (1 + totalPct / 100)).toFixed(2));
                  setQuoteItems((p) => [
                    ...p,
                    { descripcion: qqDesc.trim(), cantidad: Number(qqQty || 1), precio_venta: finalUnit },
                  ]);
                  setQqDesc('');
                  setQqBasePrice('');
                  setQuickQuoteOpen(false);
                }}
                className="min-h-[42px] flex-1 rounded-xl bg-blue-600 text-sm font-semibold text-white"
              >
                Agregar
              </button>
            </div>
          </div>
        </div>
      )}

      {corteModalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4 backdrop-blur-sm">
          <div className="w-full max-w-md rounded-2xl border border-slate-200 bg-white p-6 shadow-xl dark:border-slate-800 dark:bg-slate-900">
            <h3 className="mb-3 text-lg font-bold">Corte de Caja del Día</h3>
            <div className="space-y-2 rounded-xl border border-slate-200 bg-slate-50 p-4 font-mono text-xs dark:border-slate-800 dark:bg-slate-950">
              <div className="flex justify-between">
                <span>Efectivo Entradas:</span>
                <span>${corteSummary.efectivoIn.toFixed(2)}</span>
              </div>
              <div className="flex justify-between text-red-600">
                <span>Efectivo Salidas:</span>
                <span>-${corteSummary.efectivoOut.toFixed(2)}</span>
              </div>
              <div className="flex justify-between font-bold text-emerald-600">
                <span>Saldo Efectivo Esperado:</span>
                <span>${(corteSummary.efectivoIn - corteSummary.efectivoOut).toFixed(2)}</span>
              </div>
              <div className="my-2 border-t border-slate-200 dark:border-slate-800" />
              <div className="flex justify-between">
                <span>Tarjeta:</span>
                <span>${corteSummary.tarjeta.toFixed(2)}</span>
              </div>
              <div className="flex justify-between">
                <span>Transferencia:</span>
                <span>${corteSummary.transferencia.toFixed(2)}</span>
              </div>
              <div className="flex justify-between">
                <span>Cheque / Otros:</span>
                <span>${(corteSummary.cheque + corteSummary.otros).toFixed(2)}</span>
              </div>
            </div>
            <div className="mt-4 flex gap-2 no-print">
              <button
                type="button"
                onClick={() => window.print()}
                className="min-h-[44px] flex-1 rounded-xl border border-slate-200 text-xs font-semibold dark:border-slate-700"
              >
                Imprimir Corte
              </button>
              <button
                type="button"
                onClick={async () => {
                  const net = corteSummary.efectivoIn - corteSummary.efectivoOut;
                  await apiRequest('/api/pos/cash', {
                    method: 'POST',
                    body: JSON.stringify({
                      tipo: 'Corte',
                      monto: net,
                      concepto: `Corte de Caja (${username})`,
                      metodo_pago: 'Efectivo',
                    }),
                  });
                  setCorteModalOpen(false);
                  notify('Corte Registrado', `Corte cerrado por $${net.toFixed(2)}`);
                }}
                className="min-h-[44px] flex-1 rounded-xl bg-amber-600 text-xs font-semibold text-white"
              >
                Cerrar Turno y Registrar
              </button>
            </div>
            <button
              type="button"
              onClick={() => setCorteModalOpen(false)}
              className="mt-2 min-h-[38px] w-full text-xs text-slate-500 no-print"
            >
              Cerrar Ventana
            </button>
          </div>
        </div>
      )}

      {printedSale && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4">
          <div className="w-full max-w-sm rounded-2xl bg-white p-6 text-slate-900 shadow-2xl">
            <div className="text-center">
              <h3 className="text-base font-bold">{company.nombre}</h3>
              <p className="font-mono text-xs text-slate-500">
                Ticket #{printedSale.id} · {printedSale.fecha_registro}
              </p>
              <p className="text-xs text-slate-600">Cliente: {printedSale.cliente}</p>
            </div>
            <div className="my-3 border-y border-dashed border-slate-300 py-2 text-xs">
              {printedSale.productos.map((l, i) => (
                <div key={i} className="flex justify-between py-0.5 font-mono">
                  <span className="truncate pr-2">
                    {l.cantidad}x {l.descripcion}
                  </span>
                  <span>${(l.cantidad * l.precio_venta).toFixed(2)}</span>
                </div>
              ))}
              {printedSale.gastos_adicionales?.map((g, i) => (
                <div key={i} className="flex justify-between py-0.5 font-mono text-slate-600">
                  <span>{g.concepto}</span>
                  <span>${g.monto.toFixed(2)}</span>
                </div>
              ))}
            </div>
            <div className="flex justify-between font-mono text-base font-bold">
              <span>TOTAL</span>
              <span>${printedSale.total.toFixed(2)}</span>
            </div>
            <div className="mt-4 flex gap-2 no-print">
              <button
                type="button"
                onClick={() => window.print()}
                className="min-h-[42px] flex-1 rounded-xl bg-blue-600 text-xs font-semibold text-white"
              >
                Imprimir 80mm / PDF
              </button>
              <button
                type="button"
                onClick={() => setPrintedSale(null)}
                className="min-h-[42px] flex-1 rounded-xl border border-slate-300 text-xs font-semibold"
              >
                Cerrar
              </button>
            </div>
          </div>
        </div>
      )}

      {printedQuote && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4">
          <div className="w-full max-w-md rounded-2xl bg-white p-6 text-slate-900 shadow-2xl">
            <h3 className="text-lg font-bold">
              {company.nombre} — Cotización #{printedQuote.id}
            </h3>
            <p className="text-xs text-slate-500">
              Cliente: {printedQuote.cliente} · Vigencia: {printedQuote.vigencia || 'N/A'}
            </p>
            <div className="my-4 space-y-1 border-y border-slate-200 py-3 font-mono text-xs">
              {printedQuote.productos.map((p, idx) => (
                <div key={idx} className="flex justify-between">
                  <span>
                    {p.cantidad}x {p.descripcion}
                  </span>
                  <span>${(p.cantidad * p.precio_venta).toFixed(2)}</span>
                </div>
              ))}
            </div>
            <div className="flex justify-between font-mono text-base font-bold">
              <span>Total</span>
              <span>${printedQuote.total.toFixed(2)}</span>
            </div>
            <div className="mt-4 flex gap-2 no-print">
              <button
                type="button"
                onClick={() => window.print()}
                className="min-h-[42px] flex-1 rounded-xl bg-blue-600 text-xs font-semibold text-white"
              >
                Imprimir
              </button>
              <button
                type="button"
                onClick={() => setPrintedQuote(null)}
                className="min-h-[42px] flex-1 rounded-xl border border-slate-300 text-xs font-semibold"
              >
                Cerrar
              </button>
            </div>
          </div>
        </div>
      )}

      {detailPurchase && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4">
          <div className="w-full max-w-md rounded-2xl border border-slate-200 bg-white p-5 dark:border-slate-800 dark:bg-slate-900">
            <div className="mb-3 flex justify-between">
              <h3 className="font-bold">Compra #{detailPurchase.id}</h3>
              <button type="button" onClick={() => setDetailPurchase(null)}>
                <X className="h-5 w-5" />
              </button>
            </div>
            <div className="space-y-1.5 font-mono text-xs">
              {detailPurchase.productos.map((p, i) => (
                <div key={i} className="flex justify-between">
                  <span>
                    {p.cantidad}x {p.descripcion}
                  </span>
                  <span>${(p.cantidad * p.precio_compra).toFixed(2)}</span>
                </div>
              ))}
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
