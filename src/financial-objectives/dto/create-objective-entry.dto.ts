import {
  IsDateString,
  IsIn,
  IsInt,
  IsNumber,
  IsOptional,
  IsString,
  Min,
} from 'class-validator';

const ENTRY_TYPES = ['ADD', 'WITHDRAW', 'PAYMENT', 'INCREASE'] as const;
export type ObjectiveEntryType = (typeof ENTRY_TYPES)[number];

export class CreateObjectiveEntryDto {
  @IsIn(ENTRY_TYPES)
  type!: ObjectiveEntryType;

  @IsNumber()
  @Min(0.01)
  amount!: number;

  /** INCREASE (tarjeta) o WITHDRAW (pago desde la cuenta): categoría del gasto que se registra junto con la entrada. */
  @IsOptional()
  @IsString()
  category?: string;

  @IsOptional()
  @IsString()
  note?: string;

  @IsOptional()
  @IsInt()
  @Min(1)
  installments?: number;

  @IsOptional()
  @IsDateString()
  date?: string;

  /** INCREASE a meses ya empezada: la mensualidad que trae el próximo pago (2 = "voy en la 2 de 4"). */
  @IsOptional()
  @IsInt()
  @Min(1)
  currentInstallment?: number;
}
