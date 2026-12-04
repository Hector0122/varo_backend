import {
  IsDateString,
  IsEnum,
  IsInt,
  IsNumber,
  IsOptional,
  IsString,
  Max,
  Min,
} from 'class-validator';
import { FinancialObjectiveType } from '@prisma/client';

export class CreateFinancialObjectiveDto {
  @IsEnum(FinancialObjectiveType)
  type!: FinancialObjectiveType;

  @IsString()
  name!: string;

  @IsNumber()
  @Min(0.01)
  targetAmount!: number;

  @IsOptional()
  @IsNumber()
  @Min(0)
  @Max(100)
  savingAllocation?: number;

  @IsOptional()
  @IsDateString()
  dueDate?: string;

  @IsOptional()
  @IsInt()
  @Min(1)
  statementDay?: number;

  /** Saldo inicial (cuenta) o pendiente (deuda) si no es igual al objetivo. */
  @IsOptional()
  @IsNumber()
  @Min(0)
  currentAmount?: number;

  @IsOptional()
  @IsNumber()
  @Min(0)
  nextPayment?: number;

  @IsOptional()
  @IsNumber()
  @Min(0)
  @Max(100)
  interestRate?: number;

  @IsOptional()
  @IsDateString()
  balanceDate?: string;

  /** DEBT_PAYOFF: límite de crédito de la tarjeta. */
  @IsOptional()
  @IsNumber()
  @Min(0)
  creditLimit?: number;
}
