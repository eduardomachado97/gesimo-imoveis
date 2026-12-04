import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import { ArrayMinSize, IsArray, IsBoolean, IsDate, IsInt, IsOptional, IsPositive, ValidateNested } from 'class-validator';
import {
    AjusteManualMemoriaDto,
    ContaBancariaMemoriaDto,
    DespesaExtraMemoriaDto,
    ProprietarioMemoriaDto,
    ReajusteMemoriaDto,
} from './criar-memoria-calculo.dto';

//Despesa extra do grupo: igual à da memória por imóvel, mais a loja a que pertence (obrigatória ao lançar uma NOVA
//despesa, para saber em qual contrato ela entra)
export class DespesaExtraGrupoDto extends DespesaExtraMemoriaDto {
    @ApiPropertyOptional({ example: 3, description: 'Loja (imóvel do grupo) da despesa NOVA. Obrigatório quando origem = NOVA.' })
    @IsOptional()
    @IsInt()
    @IsPositive()
    idImovel?: number;
}

//Abatimento/acréscimo do grupo: de uma loja específica (idImovel) ou do grupo todo (sem idImovel)
export class AjusteGrupoDto extends AjusteManualMemoriaDto {
    @ApiPropertyOptional({ example: 3, description: 'Loja a que o abatimento/acréscimo pertence. Omitido = grupo todo.' })
    @IsOptional()
    @IsInt()
    @IsPositive()
    idImovel?: number;
}

//Retrato do reajuste de UM contrato do grupo (só para aparecer no documento; aplicar é ação própria no contrato)
export class ReajusteGrupoDto extends ReajusteMemoriaDto {
    @ApiProperty({ example: 10, description: 'Contrato do grupo a que o reajuste se refere' })
    @IsInt()
    @IsPositive()
    idContrato: number;
}

export class CriarMemoriaGrupoDto {
    @ApiProperty({ example: 1 })
    @IsInt()
    @IsPositive()
    idGrupo: number;

    @ApiProperty({ example: '2026-12-01', description: 'Mês de competência (qualquer dia do mês serve)' })
    @Type(() => Date)
    @IsDate()
    competencia: Date;

    @ApiProperty({ type: [ProprietarioMemoriaDto], description: 'Um item por locador que recebe em qualquer loja do grupo (nome/documento resolvidos pelo front)' })
    @IsArray()
    @ArrayMinSize(1)
    @ValidateNested({ each: true })
    @Type(() => ProprietarioMemoriaDto)
    proprietarios: ProprietarioMemoriaDto[];

    @ApiPropertyOptional({ type: [DespesaExtraGrupoDto] })
    @IsOptional()
    @IsArray()
    @ValidateNested({ each: true })
    @Type(() => DespesaExtraGrupoDto)
    despesasExtras?: DespesaExtraGrupoDto[];

    @ApiPropertyOptional({ type: [AjusteGrupoDto] })
    @IsOptional()
    @IsArray()
    @ValidateNested({ each: true })
    @Type(() => AjusteGrupoDto)
    ajustesManuais?: AjusteGrupoDto[];

    @ApiPropertyOptional({ type: ContaBancariaMemoriaDto })
    @IsOptional()
    @ValidateNested()
    @Type(() => ContaBancariaMemoriaDto)
    contaBancaria?: ContaBancariaMemoriaDto;

    @ApiPropertyOptional({ type: [ReajusteGrupoDto] })
    @IsOptional()
    @IsArray()
    @ValidateNested({ each: true })
    @Type(() => ReajusteGrupoDto)
    reajustes?: ReajusteGrupoDto[];

    @ApiPropertyOptional({ default: false, description: 'Se já existir memória deste grupo neste mês, true substitui; false (padrão) devolve a existente sem recalcular' })
    @IsOptional()
    @IsBoolean()
    regerar?: boolean;

    @ApiPropertyOptional({default: false, description: 'O LOCATÁRIO é Pessoa Jurídica: ela retém o I.R.R.F. dos locadores e deposita só o total já abatido. Resolvido pelo front a partir do cadastro do locatário. Exige tabela de IR vigente para a competência (senão 400).'})
    @IsOptional()
    @IsBoolean()
    locatarioPessoaJuridica?: boolean;
}
