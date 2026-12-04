import { Test, TestingModule } from '@nestjs/testing';
import { BadRequestException } from '@nestjs/common';
import { FinancialObjectivesController } from './financial-objectives.controller';
import { FinancialObjectivesService } from './financial-objectives.service';
import { ForecastService } from '../forecast/forecast.service';

describe('FinancialObjectivesController', () => {
  let controller: FinancialObjectivesController;
  let objectives: any;
  let forecastService: any;

  const req = { user: { id: 'user1' } } as any;

  beforeEach(async () => {
    objectives = {
      findAllAny: jest.fn(),
      findOneAny: jest.fn(),
      create: jest.fn(),
      update: jest.fn(),
      remove: jest.fn(),
      applyEntry: jest.fn(),
      getEntries: jest.fn(),
    };
    forecastService = {
      computeForecast: jest.fn(),
      computeDebtForecast: jest.fn(),
      recalculateAllForUser: jest.fn(),
    };

    const module: TestingModule = await Test.createTestingModule({
      controllers: [FinancialObjectivesController],
      providers: [
        { provide: FinancialObjectivesService, useValue: objectives },
        { provide: ForecastService, useValue: forecastService },
      ],
    }).compile();

    controller = module.get<FinancialObjectivesController>(
      FinancialObjectivesController,
    );
  });

  it('should be defined', () => {
    expect(controller).toBeDefined();
  });

  describe('findAll', () => {
    it('passes an optional type filter through to the service', async () => {
      objectives.findAllAny.mockResolvedValue([]);
      await controller.findAll(req, 'DEBT_PAYOFF');
      expect(objectives.findAllAny).toHaveBeenCalledWith(
        'user1',
        'DEBT_PAYOFF',
      );
    });
  });

  describe('addEntry', () => {
    it('rejects an entry type not valid for the objective type', async () => {
      objectives.findOneAny.mockResolvedValue({
        id: 'obj1',
        type: 'SAVING_GOAL',
        name: 'Viaje',
        currentAmount: 100,
      });

      await expect(
        controller.addEntry(req, 'obj1', {
          type: 'PAYMENT',
          amount: 10,
        } as any),
      ).rejects.toThrow(BadRequestException);
      expect(objectives.applyEntry).not.toHaveBeenCalled();
    });

    it('rejects a WITHDRAW larger than the current balance', async () => {
      objectives.findOneAny.mockResolvedValue({
        id: 'obj1',
        type: 'SAVING_GOAL',
        name: 'Viaje',
        currentAmount: 50,
      });

      await expect(
        controller.addEntry(req, 'obj1', {
          type: 'WITHDRAW',
          amount: 100,
        } as any),
      ).rejects.toThrow(BadRequestException);
      expect(objectives.applyEntry).not.toHaveBeenCalled();
    });

    it('rejects a PAYMENT larger than the current balance', async () => {
      objectives.findOneAny.mockResolvedValue({
        id: 'debt1',
        type: 'DEBT_PAYOFF',
        name: 'BBVA',
        currentAmount: 50,
      });

      await expect(
        controller.addEntry(req, 'debt1', {
          type: 'PAYMENT',
          amount: 100,
        } as any),
      ).rejects.toThrow(BadRequestException);
      expect(objectives.applyEntry).not.toHaveBeenCalled();
    });

    it('links an EXPENSE transaction for a goal ADD entry', async () => {
      objectives.findOneAny.mockResolvedValue({
        id: 'obj1',
        type: 'SAVING_GOAL',
        name: 'Viaje',
        currentAmount: 50,
      });
      objectives.applyEntry.mockResolvedValue({ id: 'obj1' });

      await controller.addEntry(req, 'obj1', {
        type: 'ADD',
        amount: 20,
      } as any);

      expect(objectives.applyEntry).toHaveBeenCalledWith(
        expect.objectContaining({
          objectiveId: 'obj1',
          userId: 'user1',
          entryType: 'ADD',
          linkedTransaction: expect.objectContaining({ type: 'EXPENSE' }),
        }),
      );
      expect(forecastService.recalculateAllForUser).toHaveBeenCalledWith(
        'user1',
      );
    });

    it('links an EXPENSE in the given category for an account WITHDRAW (pagado con la cuenta)', async () => {
      objectives.findOneAny.mockResolvedValue({
        id: 'acc1',
        type: 'SAVING_GOAL',
        name: 'Mercado Pago',
        currentAmount: 100,
      });
      objectives.applyEntry.mockResolvedValue({ id: 'acc1' });

      await controller.addEntry(req, 'acc1', {
        type: 'WITHDRAW',
        amount: 25,
        category: 'Telcel',
      } as any);

      expect(objectives.applyEntry).toHaveBeenCalledWith(
        expect.objectContaining({
          entryType: 'WITHDRAW',
          linkedTransaction: {
            type: 'EXPENSE',
            category: 'Telcel',
            note: 'Cuenta: Mercado Pago',
          },
        }),
      );
    });

    it('does not link a transaction for a debt INCREASE entry, and increments the target', async () => {
      objectives.findOneAny.mockResolvedValue({
        id: 'debt1',
        type: 'DEBT_PAYOFF',
        name: 'BBVA',
        currentAmount: 50,
      });
      objectives.applyEntry.mockResolvedValue({ id: 'debt1' });

      await controller.addEntry(req, 'debt1', {
        type: 'INCREASE',
        amount: 20,
        installments: 3,
      } as any);

      expect(objectives.applyEntry).toHaveBeenCalledWith(
        expect.objectContaining({
          entryType: 'INCREASE',
          installments: 3,
          incrementTargetAmount: true,
          linkedTransaction: undefined,
        }),
      );
    });

    describe('INCREASE a meses ya empezada', () => {
      beforeEach(() => {
        // 4 dic 2026, corte 27 y paga el 7: el próximo pago es el del corte 27 nov.
        jest.useFakeTimers().setSystemTime(new Date('2026-12-04T19:00:00Z'));
        objectives.findOneAny.mockResolvedValue({
          id: 'debt1',
          type: 'DEBT_PAYOFF',
          name: 'Mercado Pago',
          statementDay: 27,
          dueDate: new Date('2026-12-07T00:00:00Z'),
          currentAmount: 1000,
        });
        objectives.getEntries.mockResolvedValue([]);
        objectives.applyEntry.mockResolvedValue({ id: 'debt1' });
      });
      afterEach(() => jest.useRealTimers());

      it('backdates the purchase so the current installment lands on the next payment, and only adds what is left', async () => {
        await controller.addEntry(req, 'debt1', {
          type: 'INCREASE',
          amount: 289,
          installments: 4,
          currentInstallment: 2,
        } as any);

        const call = objectives.applyEntry.mock.calls[0][0];
        expect(call.date.toISOString()).toBe('2026-10-27T12:00:00.000Z');
        expect(call.balanceAmount).toBe(216.75);
        expect(call.amount).toBe(289);
      });

      it('rejects a current installment beyond the number of months', async () => {
        await expect(
          controller.addEntry(req, 'debt1', {
            type: 'INCREASE',
            amount: 289,
            installments: 4,
            currentInstallment: 5,
          } as any),
        ).rejects.toThrow(BadRequestException);
      });
    });

    it('does not fail the request when forecast recalculation throws', async () => {
      objectives.findOneAny.mockResolvedValue({
        id: 'obj1',
        type: 'SAVING_GOAL',
        name: 'Viaje',
        currentAmount: 50,
      });
      objectives.applyEntry.mockResolvedValue({ id: 'obj1' });
      forecastService.recalculateAllForUser.mockRejectedValue(
        new Error('transient db hiccup'),
      );

      await expect(
        controller.addEntry(req, 'obj1', { type: 'ADD', amount: 20 } as any),
      ).resolves.toEqual({ id: 'obj1' });
    });
  });

  describe('getMonthlySpending', () => {
    // Nov 30, 2026 at noon in Tijuana; card cuts on the 20th → cycle Nov 21 – Dec 20.
    const now = new Date('2026-11-30T20:00:00Z');
    const statementDay = 20;

    beforeEach(() => {
      jest.useFakeTimers().setSystemTime(now);
    });

    afterEach(() => {
      jest.useRealTimers();
    });

    it('sums INCREASE entries falling in the current billing cycle for each debt', async () => {
      objectives.findAllAny.mockResolvedValue([
        {
          id: 'debt1',
          type: 'DEBT_PAYOFF',
          statementDay,
          createdAt: now,
        },
      ]);
      objectives.getEntries.mockResolvedValue([
        { amount: 100, installments: 1, purchaseDate: now, createdAt: now },
      ]);

      const result = await controller.getMonthlySpending(req);

      expect(objectives.findAllAny).toHaveBeenCalledWith(
        'user1',
        'DEBT_PAYOFF',
      );
      expect(result).toEqual([
        expect.objectContaining({ debtId: 'debt1', monthlySpending: 100 }),
      ]);
    });

    it('splits an installment purchase evenly across its cycles', async () => {
      objectives.findAllAny.mockResolvedValue([
        {
          id: 'debt1',
          type: 'DEBT_PAYOFF',
          statementDay,
          createdAt: now,
        },
      ]);
      objectives.getEntries.mockResolvedValue([
        { amount: 300, installments: 3, purchaseDate: now, createdAt: now },
      ]);

      const result = await controller.getMonthlySpending(req);

      expect(result).toEqual([
        expect.objectContaining({ debtId: 'debt1', monthlySpending: 100 }),
      ]);
    });

    it('reports the period as day-after-cut through cut day, as plain dates', async () => {
      objectives.findAllAny.mockResolvedValue([
        { id: 'debt1', type: 'DEBT_PAYOFF', statementDay, createdAt: now },
      ]);
      objectives.getEntries.mockResolvedValue([]);

      const result = await controller.getMonthlySpending(req);

      expect(result).toEqual([
        expect.objectContaining({
          periodStart: '2026-11-21',
          periodEnd: '2026-12-20',
        }),
      ]);
    });

    it('leaves a purchase made on the cut day out of the following cycle', async () => {
      objectives.findAllAny.mockResolvedValue([
        { id: 'debt1', type: 'DEBT_PAYOFF', statementDay, createdAt: now },
      ]);
      const cutDay = new Date('2026-11-21T02:00:00Z'); // Nov 20, 6pm Tijuana
      const dayAfter = new Date('2026-11-21T17:00:00Z'); // Nov 21, 9am Tijuana
      objectives.getEntries.mockResolvedValue([
        {
          amount: 500,
          installments: 1,
          purchaseDate: cutDay,
          createdAt: cutDay,
        },
        {
          amount: 80,
          installments: 1,
          purchaseDate: dayAfter,
          createdAt: dayAfter,
        },
      ]);

      const result = await controller.getMonthlySpending(req);

      expect(result).toEqual([
        expect.objectContaining({ monthlySpending: 80 }),
      ]);
    });
  });

  describe('getSchedule', () => {
    it('rejects objectives that are not debts', async () => {
      objectives.findOneAny.mockResolvedValue({
        id: 'g1',
        type: 'SAVING_GOAL',
      });
      await expect(controller.getSchedule(req, 'g1')).rejects.toThrow(
        BadRequestException,
      );
    });
  });

  describe('getForecast', () => {
    it('dispatches to computeForecast for a SAVING_GOAL', async () => {
      objectives.findOneAny.mockResolvedValue({
        id: 'obj1',
        type: 'SAVING_GOAL',
      });
      await controller.getForecast(req, 'obj1');
      expect(forecastService.computeForecast).toHaveBeenCalledWith(
        'obj1',
        'user1',
      );
      expect(forecastService.computeDebtForecast).not.toHaveBeenCalled();
    });

    it('dispatches to computeDebtForecast for a DEBT_PAYOFF', async () => {
      objectives.findOneAny.mockResolvedValue({
        id: 'debt1',
        type: 'DEBT_PAYOFF',
      });
      await controller.getForecast(req, 'debt1');
      expect(forecastService.computeDebtForecast).toHaveBeenCalledWith(
        'debt1',
        'user1',
      );
      expect(forecastService.computeForecast).not.toHaveBeenCalled();
    });
  });
});
