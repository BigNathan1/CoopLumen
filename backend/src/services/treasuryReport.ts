import PdfPrinter from 'pdfmake';
import type { TDocumentDefinitions, TFontDictionary } from 'pdfmake/interfaces';

export interface TreasuryReportBalance {
  asset_type: string;
  asset_code?: string;
  asset_issuer?: string;
  balance: string;
}

export interface TreasuryReportData {
  communityId: string;
  communityName: string;
  account: string;
  balances: TreasuryReportBalance[];
  generatedAt: Date;
}

const fonts: TFontDictionary = {
  Helvetica: {
    normal: 'Helvetica',
    bold: 'Helvetica-Bold',
    italics: 'Helvetica-Oblique',
    bolditalics: 'Helvetica-BoldOblique',
  },
};

const printer = new PdfPrinter(fonts);

function formatBalance(value: string): string {
  const amount = Number(value);

  if (!Number.isFinite(amount)) {
    return value;
  }

  return amount.toLocaleString('en-US', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 7,
  });
}

export async function generateTreasuryReport(
  report: TreasuryReportData
): Promise<Buffer> {
  const balanceRows = report.balances.map((balance) => [
    balance.asset_type === 'native'
      ? 'XLM'
      : balance.asset_code ?? 'Unknown asset',
    balance.asset_issuer ?? 'Native asset',
    formatBalance(balance.balance),
  ]);

  const definition: TDocumentDefinitions = {
    pageSize: 'A4',
    pageMargins: [40, 60, 40, 60],

    info: {
      title: `Treasury Report - ${report.communityName}`,
      subject: 'CoopLumen Treasury Report',
      author: 'CoopLumen',
      creator: 'CoopLumen',
    },

    defaultStyle: {
      font: 'Helvetica',
      fontSize: 10,
    },

    content: [
      {
        text: 'COOPLUMEN',
        style: 'brand',
      },
      {
        text: 'Treasury Financial Report',
        style: 'title',
      },
      {
        text: report.communityName,
        style: 'subtitle',
      },
      {
        text: `Community ID: ${report.communityId}`,
        margin: [0, 12, 0, 4],
      },
      {
        text: `Treasury Account: ${report.account}`,
        margin: [0, 0, 0, 4],
      },
      {
        text: `Generated: ${report.generatedAt.toISOString()}`,
        margin: [0, 0, 0, 20],
      },
      {
        text: 'Treasury Balances',
        style: 'section',
      },
      {
        table: {
          headerRows: 1,
          widths: ['*', '*', 'auto'],
          body: [
            [
              { text: 'Asset', style: 'tableHeader' },
              { text: 'Issuer', style: 'tableHeader' },
              { text: 'Balance', style: 'tableHeader' },
            ],
            ...(balanceRows.length > 0
              ? balanceRows
              : [['No assets', 'N/A', '0.00']]),
          ],
        },
        layout: 'lightHorizontalLines',
      },
      {
        text: 'This document represents a point-in-time snapshot of the treasury account balances retrieved from the Stellar network.',
        style: 'footnote',
        margin: [0, 24, 0, 0],
      },
    ],

    styles: {
      brand: {
        fontSize: 11,
        bold: true,
        color: '#2563EB',
        characterSpacing: 2,
      },
      title: {
        fontSize: 22,
        bold: true,
        margin: [0, 12, 0, 4],
      },
      subtitle: {
        fontSize: 14,
        color: '#64748B',
      },
      section: {
        fontSize: 14,
        bold: true,
        margin: [0, 0, 0, 12],
      },
      tableHeader: {
        bold: true,
        color: '#FFFFFF',
        fillColor: '#1E293B',
      },
      footnote: {
        fontSize: 8,
        color: '#64748B',
        italics: true,
      },
    },

    footer: (currentPage: number, pageCount: number) => ({
      text: `CoopLumen Treasury Report | Page ${currentPage} of ${pageCount}`,
      alignment: 'center',
      fontSize: 8,
      margin: [0, 20, 0, 0],
    }),
  };

  const pdfDocument = printer.createPdfKitDocument(definition);

  return new Promise<Buffer>((resolve, reject) => {
    const chunks: Buffer[] = [];

    pdfDocument.on('data', (chunk: Buffer) => {
      chunks.push(chunk);
    });

    pdfDocument.on('end', () => {
      resolve(Buffer.concat(chunks));
    });

    pdfDocument.on('error', (error: Error) => {
      reject(error);
    });

    pdfDocument.end();
  });
}
