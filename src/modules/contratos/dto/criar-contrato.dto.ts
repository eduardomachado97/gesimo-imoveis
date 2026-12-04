import { ApiProperty, ApiPropertyOptional, ApiPropertyOptions } from "@nestjs/swagger";
import { Type } from 'class-transformer';
import { IsArray, IsDate, IsEnum, IsNotEmpty, IsNumber, IsOptional, IsPositive, IsString, Max, MaxLength, Min } from 'class-validator';
import { inspect } from "util";

export enum PeriodicidadeReajuste {
    MENSAL = 'MENSAL',
    SEMESTRAL = 'SEMESTRAL',
    ANUAL = 'ANUAL',
}

export class CriarContratoDto {
    @ApiProperty({ example: 1, description: 'ID do Imóvel no banco local (Catálogo)'})
    @IsNumber()
    @IsNotEmpty()
    idImovel: number;

    @ApiPropertyOptional({ type: [Number], example: [8], description: 'Outros imóveis cobertos pelo MESMO contrato (contrato compartilhado, ex.: Loja X e Loja Y). O valor do aluguel é um só para todos.' })
    @IsOptional()
    @IsArray()
    @IsNumber({}, { each: true })
    idsImoveisAdicionais?: number[];

    @ApiProperty({ example: 'Contrato Rua Buenos Aires, 113', description: 'Nome amigável do contrato, para identificá-lo em telas como o lançamento de despesas (sugestão: "Contrato <endereço/nome do imóvel>")' })
    @IsString()
    @IsNotEmpty()
    @MaxLength(150)
    nome: string;

    @ApiProperty({ example: 5, description: 'ID do Locador'})
    @IsNumber()
    @IsNotEmpty()
    idLocador: number;

    @ApiProperty({ example: 12, description: 'ID do Locatário'})
    @IsNumber()
    @IsNotEmpty()
    idLocatario: number;

    @ApiProperty({ example: '2026-07-01', description: 'Data de início da vigência do contrato'})
    //O @Type(() => Date) serve para converter a string 'YYYY-MM-DD' que chega no JSON para um objeto Date real no JavaScript
    @Type(() => Date)
    @IsDate()
    @IsNotEmpty()
    dataInicio: Date;

    @ApiPropertyOptional({ example: '2027-07-01', description: 'Data prevista para o fim do contrato'})
    @IsOptional()
    @Type(() => Date)
    @IsDate()
    dataFim?: Date;

    @ApiPropertyOptional({ example: '2027-01-01', description: 'Mês/ano previsto para o próximo reajuste (o dia é sempre salvo como 1º)'})
    @IsOptional()
    @Type(() => Date)
    @IsDate()
    dataReajuste?: Date;

    @ApiPropertyOptional({enum: PeriodicidadeReajuste, example: 'ANUAL', description: 'De quanto em quanto tempo o contrato é reajustado (padrão ANUAL). Decide quantos meses aplicarReajuste() avança a próxima dataReajuste.'})
    @IsOptional()
    @IsEnum(PeriodicidadeReajuste)
    periodicidade?: PeriodicidadeReajuste;

    @ApiProperty({example: 2500.50, description: 'Valor mensal do aluguel'})
    @IsNumber()
    @IsPositive()
    @IsNotEmpty()
    valorAluguel: number;

    @ApiProperty({ example: 0.07, description: 'Percentual de comissão do corretor sobre o contrato (decimal, ex: 0.07 = 7%)'})
    @IsNumber()
    @Min(0)
    @Max(1)
    @IsNotEmpty()
    comissao: number;
}