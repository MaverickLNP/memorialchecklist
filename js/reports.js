// js/reports.js — Módulo de Relatórios, WhatsApp, Dashboard Anual e Exportações (Excel / PDF)
// Memorial às Vítimas do Holocausto — Botafogo, Rio de Janeiro

const MONTH_NAMES_PT = [
  'Janeiro', 'Fevereiro', 'Março', 'Abril', 'Maio', 'Junho',
  'Julho', 'Agosto', 'Setembro', 'Outubro', 'Novembro', 'Dezembro'
];

let trendChartInstance = null;

function getTimeBasedGreeting() {
  const hourStr = new Intl.DateTimeFormat('pt-BR', {
    timeZone: 'America/Sao_Paulo',
    hour: '2-digit',
    hour12: false
  }).format(new Date());
  const hour = Number(hourStr) % 24;
  if (hour >= 5 && hour < 12) return 'Bom dia';
  if (hour >= 12 && hour < 18) return 'Boa tarde';
  return 'Boa noite';
}

function getBrasilTimestampFormatted() {
  const now = new Date();
  const datePart = new Intl.DateTimeFormat('pt-BR', {
    timeZone: 'America/Sao_Paulo',
    day: '2-digit',
    month: '2-digit',
    year: 'numeric'
  }).format(now);
  const timePart = new Intl.DateTimeFormat('pt-BR', {
    timeZone: 'America/Sao_Paulo',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false
  }).format(now);
  return `${datePart} às ${timePart}`;
}

export function copyTextToClipboard(text, showToast) {
  const payload = String(text || '');
  if (!payload) return;

  const fallbackCopy = () => {
    const area = document.getElementById('hiddenCopyArea');
    if (!area) return false;
    area.value = payload;
    area.classList.remove('sr-only');
    area.style.position = 'fixed';
    area.style.opacity = '0';
    area.focus();
    area.select();
    let ok = false;
    try {
      ok = document.execCommand('copy');
    } catch {
      ok = false;
    }
    area.classList.add('sr-only');
    area.style.position = '';
    area.style.opacity = '';
    return ok;
  };

  if (navigator.clipboard && window.isSecureContext) {
    navigator.clipboard.writeText(payload)
      .then(() => {
        if (typeof showToast === 'function') showToast('Mensagem copiada para a área de transferência!');
      })
      .catch(() => {
        if (fallbackCopy() && typeof showToast === 'function') {
          showToast('Mensagem copiada para a área de transferência!');
        }
      });
  } else if (fallbackCopy() && typeof showToast === 'function') {
    showToast('Mensagem copiada para a área de transferência!');
  }
}

export function buildWhatsAppMessage({ entries = [], period = '', formatDDMM, mode = 'full' }) {
  const greeting = getTimeBasedGreeting();
  const safeEntries = Array.isArray(entries) ? entries : [];
  const total = safeEntries.reduce((sum, item) => sum + (Number(item.visitors) || 0), 0);

  const notes = safeEntries
    .map(item => {
      const obsText = (item.obs || '').trim();
      if (!obsText) return null;
      const shortDate = typeof formatDDMM === 'function' && item.dateObj ? formatDDMM(item.dateObj) : (item.dateShort || '');
      return `• ${item.dayName}${shortDate ? ` (${shortDate})` : ''}: ${obsText}`;
    })
    .filter(Boolean);

  if (mode === 'summary') {
    const lines = [
      `${greeting}! Segue o resumo de visitação do *Memorial às Vítimas do Holocausto*:`,
      '',
      `📅 *Período:* ${period}`,
      `👥 *Total Consolidado:* *${total} ${total === 1 ? 'visitante' : 'visitantes'}*`
    ];

    if (notes.length > 0) {
      lines.push('', '📝 *Observações / Visitas Mediadas e Escolares:*', ...notes);
    }

    lines.push('', 'Atenciosamente,', 'Administração — Memorial às Vítimas do Holocausto');
    return lines.join('\n');
  }

  const dailyLines = safeEntries.map(item => {
    const shortDate = typeof formatDDMM === 'function' && item.dateObj ? formatDDMM(item.dateObj) : (item.dateShort || '');
    const count = Number(item.visitors) || 0;
    const tag = item.type === 'sporadic' || item.isSporadic ? ' _(esporádico)_' : '';
    return `• *${item.dayName} (${shortDate}):* ${count} ${count === 1 ? 'visitante' : 'visitantes'}${tag}`;
  });

  const lines = [
    `${greeting}! Segue o balanço semanal de visitação do *Memorial às Vítimas do Holocausto*:`,
    '',
    `📅 *Período:* ${period}`,
    '',
    '📊 *Detalhamento por dia:*',
    ...dailyLines,
    '',
    `👥 *Total da Semana:* *${total} ${total === 1 ? 'visitante' : 'visitantes'}*`
  ];

  if (notes.length > 0) {
    lines.push('', '📝 *Observações / Visitas Mediadas e Escolares:*', ...notes);
  }

  lines.push('', 'Atenciosamente,', 'Administração — Memorial às Vítimas do Holocausto');
  return lines.join('\n');
}

export function generateMonthlyReport({ currentState, getWeekDates, formatISO, getAllConsolidatedWeeks, showToast }) {
  const weekDates = typeof getWeekDates === 'function' ? getWeekDates(currentState?.thursdayDate) : [];
  const referenceDate = weekDates[3] || new Date();
  const targetYear = referenceDate.getFullYear();
  const targetMonth = referenceDate.getMonth(); // 0-11
  const monthPrefix = `${targetYear}-${String(targetMonth + 1).padStart(2, '0')}`;
  const monthLabel = `${MONTH_NAMES_PT[targetMonth]} de ${targetYear}`;

  const allWeeks = typeof getAllConsolidatedWeeks === 'function' ? getAllConsolidatedWeeks() : [];

  // Considera semanas cujo domingo de fechamento (thursdayDate + 3 dias) pertence ao mês selecionado
  const monthWeeks = allWeeks.filter(w => {
    if (!w.thursdayDate) return false;
    const [y, m, d] = w.thursdayDate.split('-').map(Number);
    const sunDate = new Date(y, m - 1, d + 3, 12, 0, 0);
    const sunPrefix = `${sunDate.getFullYear()}-${String(sunDate.getMonth() + 1).padStart(2, '0')}`;
    return sunPrefix === monthPrefix;
  });

  if (!monthWeeks.length) {
    if (typeof showToast === 'function') {
      showToast(`Nenhuma semana registrada para ${monthLabel}.`);
    }
    return;
  }

  const monthTotal = monthWeeks.reduce((sum, w) => sum + (Number(w.total) || 0), 0);
  const greeting = getTimeBasedGreeting();

  const weekLines = monthWeeks.map((w, idx) => {
    const wTotal = Number(w.total) || 0;
    return `• *Semana ${idx + 1} (${w.periodLabel}):* ${wTotal} ${wTotal === 1 ? 'visitante' : 'visitantes'}`;
  });

  const monthlyNotes = [];
  monthWeeks.forEach(w => {
    (w.days || []).forEach(d => {
      const obs = (d.obs || '').trim();
      if (obs) {
        monthlyNotes.push(`• ${d.dayName} (${d.dateShort}): ${obs}`);
      }
    });
  });

  const lines = [
    `${greeting}! Segue o fechamento mensal de visitação do *Memorial às Vítimas do Holocausto*:`,
    '',
    `🗓️ *Mês de Referência:* ${monthLabel}`,
    '',
    '📊 *Consolidado por Semana Operacional:*',
    ...weekLines,
    '',
    `👥 *Total Acumulado no Mês:* *${monthTotal} ${monthTotal === 1 ? 'visitante' : 'visitantes'}*`
  ];

  if (monthlyNotes.length > 0) {
    lines.push('', '📝 *Destaques, Visitas Escolares e Mediadas do Mês:*', ...monthlyNotes);
  }

  lines.push('', 'Atenciosamente,', 'Administração — Memorial às Vítimas do Holocausto');

  const reportText = lines.join('\n');
  copyTextToClipboard(reportText, null);
  if (typeof showToast === 'function') {
    showToast(`Relatório de ${monthLabel} (${monthTotal} vis.) copiado!`);
  }
}

export function renderAnnualDashboard(allWeeks = []) {
  const yearSelect = document.getElementById('dashYearSelect');
  const yearLabel = document.getElementById('dashYearLabel');
  const kpiYearTotal = document.getElementById('kpiYearTotal');
  const kpiWeekAvg = document.getElementById('kpiWeekAvg');
  const kpiBestWeek = document.getElementById('kpiBestWeek');
  const canvas = document.getElementById('visitorsTrendChart');

  const selectedYear = Number(yearSelect?.value) || new Date().getFullYear();
  if (yearLabel) yearLabel.textContent = String(selectedYear);

  const yearWeeks = (Array.isArray(allWeeks) ? allWeeks : []).filter(w => {
    if (!w.thursdayDate) return false;
    const [y, m, d] = w.thursdayDate.split('-').map(Number);
    const sunDate = new Date(y, m - 1, d + 3, 12, 0, 0);
    return sunDate.getFullYear() === selectedYear;
  });

  const activeWeeks = yearWeeks.filter(w => (Number(w.total) || 0) > 0 || w.reportSent || (w.days || []).some(d => d.done));
  const yearTotal = yearWeeks.reduce((sum, w) => sum + (Number(w.total) || 0), 0);
  const weekAvg = activeWeeks.length > 0 ? Math.round(yearTotal / activeWeeks.length) : 0;
  const bestWeek = yearWeeks.reduce((max, w) => Math.max(max, Number(w.total) || 0), 0);

  if (kpiYearTotal) kpiYearTotal.textContent = yearTotal.toLocaleString('pt-BR');
  if (kpiWeekAvg) kpiWeekAvg.textContent = weekAvg.toLocaleString('pt-BR');
  if (kpiBestWeek) kpiBestWeek.textContent = bestWeek.toLocaleString('pt-BR');

  if (!canvas || typeof window.Chart === 'undefined') return;

  const recentWeeks = yearWeeks.slice(-12);
  const labels = recentWeeks.map(w => (w.periodLabel || w.thursdayDate).replace(/\/\d{4}$/, ''));
  const values = recentWeeks.map(w => Number(w.total) || 0);

  if (trendChartInstance) {
    trendChartInstance.destroy();
    trendChartInstance = null;
  }

  const ctx = canvas.getContext('2d');
  trendChartInstance = new window.Chart(ctx, {
    type: 'bar',
    data: {
      labels: labels.length ? labels : ['Sem dados'],
      datasets: [{
        label: 'Visitantes na Semana',
        data: values.length ? values : [0],
        backgroundColor: 'rgba(245, 158, 11, 0.78)',
        borderColor: 'rgba(251, 191, 36, 1)',
        borderWidth: 1.5,
        borderRadius: 6,
        maxBarThickness: 34
      }]
    },
    options: {
      responsive: true,
      maintainAspectRatio: false,
      plugins: {
        legend: { display: false },
        tooltip: {
          backgroundColor: '#0f172a',
          titleColor: '#f8fafc',
          bodyColor: '#fbbf24',
          borderColor: '#334155',
          borderWidth: 1,
          callbacks: {
            label: (context) => ` ${Number(context.parsed.y || 0).toLocaleString('pt-BR')} visitantes`
          }
        }
      },
      scales: {
        x: {
          ticks: { color: '#94a3b8', font: { size: 10, weight: '600' } },
          grid: { display: false }
        },
        y: {
          beginAtZero: true,
          ticks: { color: '#94a3b8', font: { size: 10 } },
          grid: { color: 'rgba(51, 65, 85, 0.45)' }
        }
      }
    }
  });
}

export function exportOfficialExcel(allWeeks = [], showToast) {
  if (typeof window.XLSX === 'undefined') {
    if (typeof showToast === 'function') showToast('Biblioteca Excel (XLSX) indisponível offline.');
    return;
  }

  const selectedYear = Number(document.getElementById('dashYearSelect')?.value) || new Date().getFullYear();
  const filteredWeeks = (Array.isArray(allWeeks) ? allWeeks : []).filter(w => {
    if (!w.thursdayDate) return false;
    const [y, m, d] = w.thursdayDate.split('-').map(Number);
    const sunDate = new Date(y, m - 1, d + 3, 12, 0, 0);
    return sunDate.getFullYear() === selectedYear;
  });

  if (!filteredWeeks.length) {
    if (typeof showToast === 'function') showToast(`Sem registros para exportar em ${selectedYear}.`);
    return;
  }

  const summaryRows = filteredWeeks.map((w, index) => {
    const days = w.days || [];
    const getDayVis = (dayName) => {
      const found = days.find(d => d.dayName === dayName);
      return found ? (Number(found.visitors) || 0) : 0;
    };
    const sporadicTotal = days
      .filter(d => d.isSporadic)
      .reduce((sum, d) => sum + (Number(d.visitors) || 0), 0);

    const obsJoined = days
      .filter(d => (d.obs || '').trim())
      .map(d => `${d.dayName} (${d.dateShort}): ${d.obs.trim()}`)
      .join(' | ');

    return {
      'Semana Nº': index + 1,
      'Período Operacional': w.periodLabel || w.thursdayDate,
      'Esporádicos (Seg-Qua)': sporadicTotal,
      'Quinta-feira': getDayVis('Quinta-feira'),
      'Sexta-feira': getDayVis('Sexta-feira'),
      'Sábado': getDayVis('Sábado'),
      'Domingo': getDayVis('Domingo'),
      'Total da Semana': Number(w.total) || 0,
      'Relatório Enviado': w.reportSent ? 'Sim' : 'Pendente',
      'Observações / Visitas Mediadas e Escolares': obsJoined || '—'
    };
  });

  const grandTotal = summaryRows.reduce((sum, r) => sum + r['Total da Semana'], 0);
  summaryRows.push({
    'Semana Nº': '',
    'Período Operacional': `TOTAL CONSOLIDADO (${selectedYear})`,
    'Esporádicos (Seg-Qua)': summaryRows.reduce((s, r) => s + (Number(r['Esporádicos (Seg-Qua)']) || 0), 0),
    'Quinta-feira': summaryRows.reduce((s, r) => s + (Number(r['Quinta-feira']) || 0), 0),
    'Sexta-feira': summaryRows.reduce((s, r) => s + (Number(r['Sexta-feira']) || 0), 0),
    'Sábado': summaryRows.reduce((s, r) => s + (Number(r['Sábado']) || 0), 0),
    'Domingo': summaryRows.reduce((s, r) => s + (Number(r['Domingo']) || 0), 0),
    'Total da Semana': grandTotal,
    'Relatório Enviado': '',
    'Observações / Visitas Mediadas e Escolares': ''
  });

  const dailyDetailRows = [];
  filteredWeeks.forEach(w => {
    (w.days || []).forEach(d => {
      dailyDetailRows.push({
        'Período': w.periodLabel || w.thursdayDate,
        'Data': d.dateShort || '',
        'Dia da Semana': d.dayName || '',
        'Tipo': d.isSporadic ? 'Esporádico' : 'Regular',
        'Visitantes': Number(d.visitors) || 0,
        'Concluído': d.done ? 'Sim' : 'Não',
        'Observação': (d.obs || '').trim()
      });
    });
  });

  const wb = window.XLSX.utils.book_new();
  const wsSummary = window.XLSX.utils.json_to_sheet(summaryRows);
  wsSummary['!cols'] = [
    { wch: 11 }, { wch: 24 }, { wch: 20 }, { wch: 14 },
    { wch: 14 }, { wch: 12 }, { wch: 12 }, { wch: 18 },
    { wch: 18 }, { wch: 52 }
  ];

  const wsDaily = window.XLSX.utils.json_to_sheet(dailyDetailRows);
  wsDaily['!cols'] = [
    { wch: 22 }, { wch: 10 }, { wch: 16 }, { wch: 14 },
    { wch: 12 }, { wch: 12 }, { wch: 52 }
  ];

  window.XLSX.utils.book_append_sheet(wb, wsSummary, `Consolidado_${selectedYear}`);
  window.XLSX.utils.book_append_sheet(wb, wsDaily, `Diario_${selectedYear}`);
  window.XLSX.writeFile(wb, `Visitacao_Memorial_Holocausto_${selectedYear}.xlsx`);

  if (typeof showToast === 'function') {
    showToast(`Planilha Excel (${selectedYear}) exportada com sucesso!`);
  }
}

export function exportOfficialPdf({ allWeeks = [], currentUserProfile, formatDDMMYYYY, escapeHtml, showToast }) {
  const container = document.getElementById('printReportContainer');
  if (!container) return;

  const esc = typeof escapeHtml === 'function'
    ? escapeHtml
    : (s) => String(s || '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

  const selectedYear = Number(document.getElementById('dashYearSelect')?.value) || new Date().getFullYear();
  const filteredWeeks = (Array.isArray(allWeeks) ? allWeeks : []).filter(w => {
    if (!w.thursdayDate) return false;
    const [y, m, d] = w.thursdayDate.split('-').map(Number);
    const sunDate = new Date(y, m - 1, d + 3, 12, 0, 0);
    return sunDate.getFullYear() === selectedYear;
  });

  if (!filteredWeeks.length) {
    if (typeof showToast === 'function') showToast(`Sem registros para gerar PDF de ${selectedYear}.`);
    return;
  }

  const totalYear = filteredWeeks.reduce((sum, w) => sum + (Number(w.total) || 0), 0);
  const generatedAt = getBrasilTimestampFormatted();
  const emitterName = esc(currentUserProfile?.name || 'Administração');
  const emitterRole = esc(currentUserProfile?.roleTitle || 'Memorial às Vítimas do Holocausto');

  const rowsHtml = filteredWeeks.map((w, idx) => {
    const daysSummary = (w.days || [])
      .map(d => `${esc(d.dayName.slice(0, 3))} (${esc(d.dateShort)}): <strong>${Number(d.visitors) || 0}</strong>`)
      .join(' &nbsp;|&nbsp; ');

    const obsList = (w.days || [])
      .filter(d => (d.obs || '').trim())
      .map(d => `<div>• <strong>${esc(d.dayName)} (${esc(d.dateShort)}):</strong> ${esc(d.obs.trim())}</div>`)
      .join('');

    return `
      <tr style="border-bottom: 1px solid #cbd5e1; page-break-inside: avoid;">
        <td style="padding: 8px; font-weight: 700; text-align: center; color: #0f172a;">${idx + 1}</td>
        <td style="padding: 8px; font-weight: 600; color: #0f172a; white-space: nowrap;">${esc(w.periodLabel)}</td>
        <td style="padding: 8px; font-size: 11px; color: #334155;">
          <div>${daysSummary}</div>
          ${obsList ? `<div style="margin-top: 4px; color: #475569; font-size: 10.5px;">${obsList}</div>` : ''}
        </td>
        <td style="padding: 8px; font-weight: 800; text-align: right; color: #0f172a; white-space: nowrap;">
          ${(Number(w.total) || 0).toLocaleString('pt-BR')}
        </td>
      </tr>
    `;
  }).join('');

  container.innerHTML = `
    <div style="font-family: 'Inter', Arial, sans-serif; color: #0f172a; max-width: 820px; margin: 0 auto;">
      <div style="display: flex; justify-content: space-between; align-items: center; border-bottom: 2px solid #0f172a; padding-bottom: 12px; margin-bottom: 16px;">
        <div>
          <div style="font-size: 11px; font-weight: 700; text-transform: uppercase; letter-spacing: 0.08em; color: #475569;">
            Associação Cultural Memorial Holocausto — Botafogo, Rio de Janeiro
          </div>
          <h1 style="font-size: 20px; font-weight: 800; margin: 4px 0 2px 0; color: #0f172a;">
            Memorial às Vítimas do Holocausto
          </h1>
          <div style="font-size: 13px; font-weight: 600; color: #334155;">
            Relatório Oficial de Visitação Consolidada — Exercício ${selectedYear}
          </div>
        </div>
        <div style="text-align: right; background: #f8fafc; border: 1px solid #cbd5e1; border-radius: 8px; padding: 10px 14px;">
          <div style="font-size: 10px; font-weight: 700; text-transform: uppercase; color: #475569;">Total Acumulado (${selectedYear})</div>
          <div style="font-size: 22px; font-weight: 800; color: #0f172a;">${totalYear.toLocaleString('pt-BR')}</div>
          <div style="font-size: 10px; color: #64748b;">${filteredWeeks.length} semanas registradas</div>
        </div>
      </div>

      <table style="width: 100%; border-collapse: collapse; font-size: 12px; margin-bottom: 24px;">
        <thead>
          <tr style="background: #0f172a; color: #ffffff; text-align: left;">
            <th style="padding: 8px; width: 42px; text-align: center;">Sem.</th>
            <th style="padding: 8px; width: 145px;">Período</th>
            <th style="padding: 8px;">Detalhamento Diário e Observações</th>
            <th style="padding: 8px; width: 85px; text-align: right;">Total</th>
          </tr>
        </thead>
        <tbody>
          ${rowsHtml}
        </tbody>
        <tfoot>
          <tr style="background: #f1f5f9; border-top: 2px solid #0f172a;">
            <td colspan="3" style="padding: 10px 8px; font-weight: 800; text-transform: uppercase;">Total Geral Consolidado (${selectedYear})</td>
            <td style="padding: 10px 8px; font-weight: 800; font-size: 14px; text-align: right;">${totalYear.toLocaleString('pt-BR')}</td>
          </tr>
        </tfoot>
      </table>

      <div style="margin-top: 42px; padding-top: 16px; border-top: 1px dashed #94a3b8; display: flex; justify-content: space-between; align-items: flex-end; page-break-inside: avoid;">
        <div style="font-size: 11px; color: #475569;">
          Emitido eletronicamente via Sistema de Visitação em ${generatedAt} (Horário de Brasília).
        </div>
        <div style="text-align: center; min-width: 240px;">
          <div style="border-top: 1px solid #0f172a; padding-top: 6px; font-size: 12px; font-weight: 700;">
            ${emitterName}
          </div>
          <div style="font-size: 11px; color: #475569;">${emitterRole}</div>
        </div>
      </div>
    </div>
  `;

  if (typeof showToast === 'function') {
    showToast('Abrindo visualização para salvar em PDF...');
  }

  setTimeout(() => {
    window.print();
  }, 150);
}
