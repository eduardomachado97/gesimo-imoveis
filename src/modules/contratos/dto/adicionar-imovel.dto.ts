import { ApiProperty } from '@nestjs/swagger';
import { IsNotEmpty, IsNumber, IsPositive } from 'class-validator';

export class AdicionarImovelDto {
    @ApiProperty({ example: 4, description: 'ID do imóvel (DISPONÍVEL) que passa a ser coberto pelo contrato' })
    @IsNumber()
    @IsPositive()
    @IsNotEmpty()
    idImovel: number;
}
