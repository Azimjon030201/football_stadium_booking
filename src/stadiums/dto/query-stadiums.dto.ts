import { ApiPropertyOptional } from '@nestjs/swagger';
import { FieldType } from '@prisma/client';
import { Type } from 'class-transformer';
import { IsEnum, IsInt, IsNumber, IsOptional, IsString, Max, MaxLength, Min } from 'class-validator';

export class QueryStadiumsDto {
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  page: number = 1;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(100)
  limit: number = 20;

  @ApiPropertyOptional({ description: 'Nom yoki manzil bo‘yicha qidiruv (katta-kichik harf farqsiz)' })
  @IsOptional()
  @IsString()
  @MaxLength(100)
  search?: string;

  @ApiPropertyOptional({ minimum: 0, description: 'Maydon soatlik narxi shundan kam bo‘lmasin' })
  @IsOptional()
  @Type(() => Number)
  @IsNumber()
  @Min(0)
  minPrice?: number;

  @ApiPropertyOptional({ minimum: 0, description: 'Maydon soatlik narxi shundan oshmasin' })
  @IsOptional()
  @Type(() => Number)
  @IsNumber()
  @Min(0)
  maxPrice?: number;

  @ApiPropertyOptional({ enum: FieldType, description: 'Maydon turi' })
  @IsOptional()
  @IsEnum(FieldType)
  fieldType?: FieldType;
}
