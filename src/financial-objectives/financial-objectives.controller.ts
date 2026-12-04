import {
  BadRequestException,
  Body,
  Controller,
  Delete,
  Get,
  Param,
  Patch,
  Post,
  Query,
  Req,
} from '@nestjs/common';
import { FinancialObjectiveType } from '@prisma/client';
import { RequestWithUser } from '../types/request-with-user';
import { ForecastService } from '../forecast/forecast.service';
import { SYSTEM_CATEGORIES } from '../categories/system-categories.constant';
import { parseDateInput } from '../common/date.util';
import {
  addCycles,
  getBillingCycleCut,
  getCurrentBillingPeriod,
} from './billing-cycle.util';
import { buildDebtSchedule, splitInstallments } from './debt-schedule';
import { FinancialObjectivesService } from './financial-objectives.service';
import { CreateFinancialObjectiveDto } from './dto/create-financial-objective.dto';
import { UpdateFinancialObjectiveDto } from './dto/update-financial-objective.dto';
import {
  CreateObjectiveEntryDto,
  ObjectiveEntryType,
} from './dto/create-objective-entry.dto';

const NOT_FOUND = 'Financial objective not found';
const ALL_ENTRY_TYPES: ObjectiveEntryType[] = [
  'ADD',
  'WITHDRAW',
  'PAYMENT',
  'INCREASE',
];
const ALLOWED_ENTRY_TYPES: Record<
  FinancialObjectiveType,
  ObjectiveEntryType[]
> = {
  SAVING_GOAL: ['ADD', 'WITHDRAW'],
  DEBT_PAYOFF: ['PAYMENT', 'INCREASE'],
};

@Controller('objectives')
export class FinancialObjectivesController {
  constructor(
    private objectives: FinancialObjectivesService,
    private forecastService: ForecastService,
  ) {}

  @Get()
  findAll(
    @Req() req: RequestWithUser,
    @Query('type') type?: FinancialObjectiveType,
  ) {
    return this.objectives.findAllAny(req.user.id, type);
  }

  @Get(':id')
  findOne(@Req() req: RequestWithUser, @Param('id') id: string) {
    return this.objectives.findOneAny(id, req.user.id);
  }

  @Post()
  create(
    @Req() req: RequestWithUser,
    @Body() dto: CreateFinancialObjectiveDto,
  ) {
    return this.objectives.create(req.user.id, dto.type, {
      name: dto.name,
      targetAmount: dto.targetAmount,
      savingAllocation: dto.savingAllocation,
      dueDate: dto.dueDate ? new Date(dto.dueDate) : undefined,
      statementDay: dto.statementDay,
      currentAmount: dto.currentAmount,
      nextPayment: dto.nextPayment,
      interestRate: dto.interestRate,
      balanceDate: dto.balanceDate ? new Date(dto.balanceDate) : undefined,
      creditLimit: dto.creditLimit,
    });
  }

  @Patch(':id')
  async update(
    @Req() req: RequestWithUser,
    @Param('id') id: string,
    @Body() dto: UpdateFinancialObjectiveDto,
  ) {
    const objective = await this.objectives.findOneAny(id, req.user.id);
    return this.objectives.update(id, req.user.id, objective.type, NOT_FOUND, {
      name: dto.name,
      targetAmount: dto.targetAmount,
      currentAmount: dto.currentAmount,
      savingAllocation: dto.savingAllocation,
      ...(dto.dueDate !== undefined && {
        dueDate: dto.dueDate ? new Date(dto.dueDate) : null,
      }),
      statementDay: dto.statementDay,
      nextPayment: dto.nextPayment,
      interestRate: dto.interestRate,
      ...(dto.balanceDate !== undefined && {
        balanceDate: new Date(dto.balanceDate),
      }),
      creditLimit: dto.creditLimit,
    });
  }

  @Delete(':id')
  async remove(@Req() req: RequestWithUser, @Param('id') id: string) {
    const objective = await this.objectives.findOneAny(id, req.user.id);
    return this.objectives.remove(id, req.user.id, objective.type, NOT_FOUND);
  }

  @Post(':id/entries')
  async addEntry(
    @Req() req: RequestWithUser,
    @Param('id') id: string,
    @Body() dto: CreateObjectiveEntryDto,
  ) {
    const objective = await this.objectives.findOneAny(id, req.user.id);

    if (!ALLOWED_ENTRY_TYPES[objective.type].includes(dto.type)) {
      throw new BadRequestException(
        `Entry type ${dto.type} is not valid for a ${objective.type} objective`,
      );
    }

    if (
      (dto.type === 'WITHDRAW' || dto.type === 'PAYMENT') &&
      Number(objective.currentAmount) < dto.amount
    ) {
      throw new BadRequestException(
        dto.type === 'WITHDRAW'
          ? 'No hay suficiente ahorro para retirar'
          : 'El pago no puede ser mayor al saldo pendiente',
      );
    }

    let date = dto.date ? parseDateInput(dto.date) : new Date();
    let balanceAmount: number | undefined;
    const installments = dto.installments ?? 1;
    const current = dto.type === 'INCREASE' ? (dto.currentInstallment ?? 1) : 1;
    if (current > installments) {
      throw new BadRequestException(
        'La mensualidad actual no puede ser mayor al número de meses',
      );
    }
    if (current > 1) {
      // Compra ya empezada: la mensualidad `current` cae en el próximo pago, así que
      // la primera fue `current - 1` cortes antes; las ya pagadas no suben el saldo.
      const statementDay = objective.statementDay ?? 1;
      const { payableCut } = await this.scheduleFor(objective);
      const firstCut = addCycles(
        new Date(payableCut),
        -(current - 1),
        statementDay,
      );
      date = new Date(firstCut.getTime() + 12 * 60 * 60 * 1000);
      const paid = splitInstallments(dto.amount, installments)
        .slice(0, current - 1)
        .reduce((sum, part) => sum + part, 0);
      balanceAmount = Math.round((dto.amount - paid) * 100) / 100;
    }

    const updated = await this.objectives.applyEntry({
      objectiveId: id,
      userId: req.user.id,
      amount: dto.amount,
      entryType: dto.type,
      note: dto.note,
      ...(dto.type === 'INCREASE' && { installments }),
      date,
      balanceAmount,
      linkedTransaction: this.buildLinkedTransaction(
        objective,
        dto.type,
        dto.note,
        dto.category,
      ),
      incrementTargetAmount: dto.type === 'INCREASE',
    });

    await this.safeRecalculate(req.user.id);
    return updated;
  }

  @Get(':id/entries')
  async getEntries(@Req() req: RequestWithUser, @Param('id') id: string) {
    await this.objectives.findOneAny(id, req.user.id);
    return this.objectives.getEntries(id, ALL_ENTRY_TYPES);
  }

  @Get(':id/schedule')
  async getSchedule(@Req() req: RequestWithUser, @Param('id') id: string) {
    const objective = await this.objectives.findOneAny(id, req.user.id);
    if (objective.type !== 'DEBT_PAYOFF') {
      throw new BadRequestException(
        'Solo las deudas tienen calendario de pagos',
      );
    }
    return this.scheduleFor(objective);
  }

  @Get(':id/forecast')
  async getForecast(@Req() req: RequestWithUser, @Param('id') id: string) {
    const objective = await this.objectives.findOneAny(id, req.user.id);
    return objective.type === 'SAVING_GOAL'
      ? this.forecastService.computeForecast(id, req.user.id)
      : this.forecastService.computeDebtForecast(id, req.user.id);
  }

  // Billing-cycle-aware monthly spending for DEBT_PAYOFF objectives, ported
  // as-is from the (removed) DebtService.getMonthlySpending — this is the one
  // piece of debt-specific business logic that doesn't fit the generic
  // FinancialObjectivesService and has no equivalent elsewhere under
  // /objectives, per specs/objective-api/spec.md.
  @Get('spending/monthly')
  async getMonthlySpending(@Req() req: RequestWithUser) {
    const debts = await this.objectives.findAllAny(req.user.id, 'DEBT_PAYOFF');
    const now = new Date();

    const results: {
      debtId: string;
      monthlySpending: number;
      periodStart: string;
      periodEnd: string;
    }[] = [];

    for (const debt of debts) {
      const statementDay = debt.statementDay ?? 1;
      const { cycleCut, periodStart, periodEnd } = getCurrentBillingPeriod(
        statementDay,
        now,
      );

      const increases = await this.objectives.getEntries(debt.id, ['INCREASE']);

      let monthlySpending = 0;

      for (const entry of increases) {
        const installments = entry.installments ?? 1;
        const purchaseDate = entry.purchaseDate
          ? new Date(entry.purchaseDate)
          : new Date(entry.createdAt);
        const firstCycleCut = getBillingCycleCut(purchaseDate, statementDay);

        splitInstallments(Number(entry.amount), installments).forEach(
          (portion, m) => {
            const cut = addCycles(firstCycleCut, m, statementDay);
            if (cut.getTime() === cycleCut.getTime()) {
              monthlySpending += portion;
            }
          },
        );
      }

      results.push({
        debtId: debt.id,
        monthlySpending: Math.round(monthlySpending * 100) / 100,
        periodStart,
        periodEnd,
      });
    }

    return results;
  }

  private async scheduleFor(debt: {
    id: string;
    statementDay: number | null;
    dueDate: Date | null;
    currentAmount: unknown;
  }) {
    const entries = await this.objectives.getEntries(debt.id, [
      'INCREASE',
      'PAYMENT',
    ]);
    return buildDebtSchedule({
      statementDay: debt.statementDay ?? 1,
      dueDate: debt.dueDate,
      currentAmount: Number(debt.currentAmount),
      entries: entries.map((e) => ({
        id: e.id,
        type: e.type,
        amount: Number(e.amount),
        installments: e.installments ?? 1,
        purchaseDate: e.purchaseDate ?? e.createdAt,
        note: e.note,
      })),
      now: new Date(),
    });
  }

  private buildLinkedTransaction(
    objective: { name: string },
    entryType: ObjectiveEntryType,
    note?: string,
    category?: string,
  ) {
    if (entryType === 'ADD') {
      return {
        type: 'EXPENSE' as const,
        category: SYSTEM_CATEGORIES.SAVINGS,
        note: note ?? `Ahorro: ${objective.name}`,
      };
    }
    if (entryType === 'WITHDRAW' && category) {
      // Pago directo desde la cuenta (p. ej. Mercado Pago): gasto en su categoría y baja el saldo.
      return {
        type: 'EXPENSE' as const,
        category,
        note: note ?? `Cuenta: ${objective.name}`,
      };
    }
    if (entryType === 'WITHDRAW') {
      return {
        type: 'INCOME' as const,
        category: SYSTEM_CATEGORIES.SAVINGS,
        note: note ?? `Retiro: ${objective.name}`,
      };
    }
    if (entryType === 'PAYMENT') {
      return {
        type: 'EXPENSE' as const,
        category: SYSTEM_CATEGORIES.DEBT_PAYMENT,
        note: note ?? `Pago: ${objective.name}`,
      };
    }
    if (entryType === 'INCREASE' && category) {
      // Compra con tarjeta: es un gasto (cuenta en la categoría) y sube la deuda.
      return {
        type: 'EXPENSE' as const,
        category,
        note: note ?? `Tarjeta: ${objective.name}`,
      };
    }
    return undefined; // INCREASE sin categoría (ajuste de saldo) no crea movimiento
  }

  // Forecast recalculation is a derived side effect of the write above, not
  // the write itself — a transient failure here (e.g. a DB hiccup) shouldn't
  // report the entry as failed when it was already committed. Same fix as
  // TransactionsService.safeRecalculate.
  private async safeRecalculate(userId: string) {
    try {
      await this.forecastService.recalculateAllForUser(userId);
    } catch {
      // Ignored on purpose; the next recalculation catches it up.
    }
  }
}
