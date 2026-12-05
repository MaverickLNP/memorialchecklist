let trendChartInstance = null;

function getTimeGreeting() {
  const hourStr = new Intl.DateTimeFormat('pt-BR', {
    timeZone: 'America/Sao_Paulo',
    hour: '2-digit',
    hour12: false
  }).format(new Date());

  const hour = Number(hourStr) % 24;
  if (hour < 12) return 'Bom dia';
  if (hour < 18) return 'Boa tarde';
  return 'Boa noite';
}

export function copyTextToClipboard(text, showToast) {
  const hiddenArea = document.getElementById('hiddenCopyArea');
  if (hiddenArea) {
    hiddenArea.value = text;
    hiddenArea.classList.remove('sr-only');
    hiddenArea.select();
    hiddenArea.setSelectionRange(0, 99999);
    try {
      document.execCommand('copy');
    } catch {
      navigator.clipboard?.writeText(text);
    }
    hiddenArea.classList.add('sr-only');
  } else {
    navigator.clipboard?.writeText(text);
  }
  if (showToast) showToast('Copiado para a área de transferência!');
}

export function buildWhatsAppMessage({ entries, period, formatDDMM, mode = 'full' }) {
  const greeting = getTimeGreeting();
  const total = entries.reduce((acc, item) => acc + (Number(item.visitors) || 0), 0);
  const totalLabel = total === 1 ? '1 visitante' : `${total} visitantes`;

  const lines = [
    `${greeting}, pessoal! Segue o balanço de visitação do Memorial às Vítimas do Holocausto referente ao período de *${period}*:\n`
  ];

  entries.forEach((entry) => {
    const count = Number(entry.visitors) || 0;
    const labelVisitantes = count === 1 ? '1 visitante' : `${count} visitantes`;
    const dateShort = formatDDMM(entry.dateObj);
    const extraTag = entry.type === 'sporadic' ? ' _(Visita esporádica)_' : '';
    lines.push(`• *${entry.dayName} (${dateShort}):* ${labelVisitantes}${extraTag}`);
  });

  lines.push(`\n*Total do período:* ${totalLabel}`);

  if (mode === 'full') {
    const notesList = entries
      .filter((entry) => (entry.obs || '').trim().length > 0)
      .map((entry) => `• ${entry.dayName} (${formatDDMM(entry.dateObj)}): ${entry.obs.trim()}`);

    if (notesList.length > 0) {
      lines.push(`\n_Observações:_`);
      lines.push(...notesList);
    }
  }

  return lines.join('\n');
}

export function generateMonthlyReport({ currentState, getWeekDates, formatISO, getAllConsolidatedWeeks, showToast }) {
  const greeting = getTimeGreeting();
  const weekDates = getWeekDates(currentState.thursdayDate);
  const sundayDate = weekDates[3];
  const year = sundayDate.getFullYear();
  const month = sundayDate.getMonth() + 1;
  const targetPrefix = `${year}-${String(month).padStart(2, '0')}`;

  const monthWeeks = getAllConsolidatedWeeks().filter(item => {
    if (!item.thursdayDate) return false;
    const itemSundayPrefix = formatISO(getWeekDates(item.thursdayDate)[3]).slice(0, 7);
    return item.thursdayDate.startsWith(targetPrefix) || itemSundayPrefix === targetPrefix;
  });

  if (!monthWeeks.length) {
    showToast('Nenhuma semana encontrada para este mês.');
    return;
  }

  const monthName = new Date(year, month - 1, 1).toLocaleDateString('pt-BR', { month: 'long', year: 'numeric' });
  const capitalizedMonth = monthName.charAt(0).toUpperCase() + monthName.slice(1);

  let grandTotal = 0;
  const monthObs = [];
  const lines = [
    `${greeting}, pessoal! Segue o fechamento mensal do Memorial:\n`,
    `🏛️ *MEMORIAL ÀS VÍTIMAS DO HOLOCAUSTO*`,
    `📊 *Relatório Fechado do Mês — ${capitalizedMonth}*\n`,
    `*Detalhamento por Semana:*`
  ];

  [...monthWeeks]
    .sort((a, b) => a.thursdayDate.localeCompare(b.thursdayDate))
    .forEach(item => {
      grandTotal += Number(item.total) || 0;
      lines.push(`• *Semana (${item.periodLabel}):* ${item.total} visitantes`);
      (item.days || []).forEach(d => {
        if (d.obs && d.obs.trim()) {
          monthObs.push(`${d.dayName} (${d.dateShort}): ${d.obs.trim()}`);
        }
      });
    });

  const avgPerWeek = Math.round(grandTotal / monthWeeks.length);
  lines.push(`\n📈 *Total Geral do Mês:* ${grandTotal} visitantes`);
  lines.push(`🗓️ *Média Semanal:* ~${avgPerWeek} visitantes`);

  if (monthObs.length) {
    lines.push(`\n📝 *Observações Registradas:*`);
    monthObs.forEach(obs => lines.push(`- ${obs}`));
  }

  const reportText = lines.join('\n');
  copyTextToClipboard(reportText);
  showToast(`Relatório de ${capitalizedMonth} copiado!`);
  window.open(`https://api.whatsapp.com/send?text=${encodeURIComponent(reportText)}`, '_blank');
}

export function renderAnnualDashboard(allWeeks) {
  const yearSelect = document.getElementById('dashYearSelect');
  const yearLabel = document.getElementById('dashYearLabel');
  if (!yearSelect) return;

  const currentYearStr = String(new Date().getFullYear());
  const yearsSet = new Set(['2026', '2027', '2028', '2029', '2030', currentYearStr]);
  allWeeks.forEach(w => {
    if (w.thursdayDate?.length >= 4) yearsSet.add(w.thursdayDate.slice(0, 4));
  });

  const sortedYears = Array.from(yearsSet).sort((a, b) => b.localeCompare(a));
  const selectedYear = yearSelect.value && yearsSet.has(yearSelect.value)
    ? yearSelect.value
    : (yearsSet.has(currentYearStr) ? currentYearStr : sortedYears[0]);

  yearSelect.innerHTML = sortedYears.map(y => `<option value="${y}" ${y === selectedYear ? 'selected' : ''}>${y}</option>`).join('');
  if (yearLabel) yearLabel.textContent = selectedYear;

  const yearWeeks = allWeeks.filter(w => (w.thursdayDate || '').startsWith(selectedYear));
  const yearTotal = yearWeeks.reduce((acc, w) => acc + (Number(w.total) || 0), 0);
  const weekAvg = yearWeeks.length ? Math.round(yearTotal / yearWeeks.length) : 0;
  const bestWeek = yearWeeks.reduce((max, w) => Math.max(max, Number(w.total) || 0), 0);

  document.getElementById('kpiYearTotal').textContent = yearTotal.toLocaleString('pt-BR');
  document.getElementById('kpiWeekAvg').textContent = weekAvg.toLocaleString('pt-BR');
  document.getElementById('kpiBestWeek').textContent = bestWeek.toLocaleString('pt-BR');

  const chartWeeks = yearWeeks.slice(-10);
  const labels = chartWeeks.map(w => (w.periodLabel || '').replace(/\/\d{4}$/, ''));
  const values = chartWeeks.map(w => Number(w.total) || 0);

  const canvas = document.getElementById('visitorsTrendChart');
  if (!canvas || typeof Chart === 'undefined') return;
  if (trendChartInstance) trendChartInstance.destroy();

  trendChartInstance = new Chart(canvas.getContext('2d'), {
    type: 'bar',
    data: {
      labels: labels.length ? labels : ['Sem dados'],
      datasets: [{
        label: 'Visitantes',
        data: values.length ? values : [0],
        backgroundColor: 'rgba(245, 158, 11, 0.78)',
        borderColor: '#fbbf24',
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
          titleColor: '#fbbf24',
          bodyColor: '#f8fafc',
          borderColor: '#334155',
          borderWidth: 1,
          callbacks: { label: (ctx) => ` ${ctx.parsed.y} visitantes` }
        }
      },
      scales: {
        x: { grid: { display: false }, ticks: { color: '#94a3b8', font: { size: 10, weight: '600' } } },
        y: { beginAtZero: true, grid: { color: 'rgba(51, 65, 85, 0.4)' }, ticks: { color: '#94a3b8', font: { size: 10 } } }
      }
    }
  });
}

export function exportOfficialExcel(allWeeks, showToast) {
  if (typeof XLSX === 'undefined') {
    showToast('Biblioteca Excel ainda carregando.');
    return;
  }
  const selectedYear = document.getElementById('dashYearSelect')?.value || String(new Date().getFullYear());
  const yearWeeks = allWeeks.filter(w => (w.thursdayDate || '').startsWith(selectedYear));

  if (!yearWeeks.length) {
    showToast('Nenhum registro encontrado para exportar.');
    return;
  }

  const rows = [];
  yearWeeks.forEach(w => {
    (w.days || []).forEach(d => {
      rows.push({
        'Período Semanal': w.periodLabel,
        'Dia da Semana': d.dayName,
        'Data': `${d.dateShort}/${selectedYear}`,
        'Visitantes': Number(d.visitors) || 0,
        'Tipo': d.isSporadic ? 'Esporádico' : 'Grade Regular',
        'Observação': d.obs || '',
        'Relatório Enviado': w.reportSent ? 'Sim' : 'Pendente'
      });
    });
  });

  const summaryRows = yearWeeks.map(w => ({
    'Período Semanal': w.periodLabel,
    'Total de Visitantes': Number(w.total) || 0,
    'Status Diretoria': w.reportSent ? 'Enviado' : 'Pendente',
    'Registro': w.savedAt || ''
  }));

  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(summaryRows), 'Resumo Semanal');
  XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(rows), 'Detalhamento Diário');
  XLSX.writeFile(wb, `Memorial_Visitacao_${selectedYear}.xlsx`);
  showToast(`Planilha Memorial_Visitacao_${selectedYear}.xlsx baixada!`);
}

export function exportOfficialPdf({ allWeeks, currentUserProfile, formatDDMMYYYY, escapeHtml, showToast }) {
  const selectedYear = document.getElementById('dashYearSelect')?.value || String(new Date().getFullYear());
  const yearWeeks = allWeeks.filter(w => (w.thursdayDate || '').startsWith(selectedYear));

  if (!yearWeeks.length) {
    showToast('Nenhum registro encontrado para gerar PDF.');
    return;
  }

  const totalYear = yearWeeks.reduce((acc, w) => acc + (Number(w.total) || 0), 0);
  const avgWeek = Math.round(totalYear / yearWeeks.length);
  const printContainer = document.getElementById('printReportContainer');

  const weeksTableRows = yearWeeks.map(w => {
    const obsSummary = (w.days || [])
      .filter(d => d.obs && d.obs.trim())
      .map(d => `${d.dayName.split('-')[0]} (${d.dateShort}): ${escapeHtml(d.obs)}`)
      .join(' | ');

    return `
      <tr style="border-bottom: 1px solid #cbd5e1;">
        <td style="padding: 8px; font-weight: 600;">${escapeHtml(w.periodLabel)}</td>
        <td style="padding: 8px; text-align: center; font-weight: 700;">${w.total}</td>
        <td style="padding: 8px; font-size: 11px; color: #334155;">${obsSummary || '—'}</td>
        <td style="padding: 8px; text-align: center; font-size: 11px;">${w.reportSent ? 'Enviado' : 'Pendente'}</td>
      </tr>
    `;
  }).join('');

  printContainer.innerHTML = `
    <div style="font-family: Inter, Arial, sans-serif; color: #0f172a; max-width: 800px; margin: 0 auto;">
      <div style="border-bottom: 3px solid #facc15; padding-bottom: 12px; margin-bottom: 20px; display: flex; justify-content: space-between; align-items: center;">
        <div>
          <h1 style="font-size: 18px; font-weight: 800; margin: 0;">MEMORIAL ÀS VÍTIMAS DO HOLOCAUSTO</h1>
          <p style="font-size: 12px; color: #475569; margin: 4px 0 0 0;">Relatório Consolidado de Visitação — Exercício ${selectedYear}</p>
        </div>
        <div style="text-align: right; font-size: 11px; color: #475569;">
          <div>Emitido em: ${formatDDMMYYYY(new Date())}</div>
          <div>Responsável: ${escapeHtml(currentUserProfile?.name || 'Administração')}</div>
        </div>
      </div>
      <div style="display: flex; gap: 16px; margin-bottom: 20px;">
        <div style="flex: 1; border: 1px solid #cbd5e1; border-radius: 8px; padding: 12px;">
          <div style="font-size: 10px; text-transform: uppercase; color: #64748b; font-weight: 700;">Total Acumulado (${selectedYear})</div>
          <div style="font-size: 22px; font-weight: 800; margin-top: 4px;">${totalYear.toLocaleString('pt-BR')} visitantes</div>
        </div>
        <div style="flex: 1; border: 1px solid #cbd5e1; border-radius: 8px; padding: 12px;">
          <div style="font-size: 10px; text-transform: uppercase; color: #64748b; font-weight: 700;">Semanas Registradas</div>
          <div style="font-size: 22px; font-weight: 800; margin-top: 4px;">${yearWeeks.length} semanas</div>
        </div>
        <div style="flex: 1; border: 1px solid #cbd5e1; border-radius: 8px; padding: 12px;">
          <div style="font-size: 10px; text-transform: uppercase; color: #64748b; font-weight: 700;">Média por Semana</div>
          <div style="font-size: 22px; font-weight: 800; margin-top: 4px;">~${avgWeek.toLocaleString('pt-BR')} vis.</div>
        </div>
      </div>
      <table style="width: 100%; border-collapse: collapse; font-size: 12px;">
        <thead>
          <tr style="background: #f1f5f9; border-bottom: 2px solid #94a3b8; text-align: left;">
            <th style="padding: 8px;">Período</th>
            <th style="padding: 8px; text-align: center;">Visitantes</th>
            <th style="padding: 8px;">Observações / Ocorrências</th>
            <th style="padding: 8px; text-align: center;">Status</th>
          </tr>
        </thead>
        <tbody>${weeksTableRows}</tbody>
      </table>
    </div>
  `;

  window.print();
}
