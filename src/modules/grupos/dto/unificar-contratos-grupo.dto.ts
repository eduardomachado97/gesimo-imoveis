import { ApiProperty } from '@nestjs/swagger';
import { ArrayNotEmpty, IsArray, IsNumberString } from 'class-validator';

export class UnificarContratosGrupoDto {
    @ApiProperty({ example: '12', description: 'ID do contrato que FICA e passa a cobrir as lojas dos duplicados' })
    @IsNumberString()
    idContratoQueFica: string;

    @ApiProperty({
        example: ['13', '14'],
        description: 'IDs dos contratos duplicados: são excluídos (lógico) e a loja de cada um entra no contrato que fica',
    })
    @IsArray()
    @ArrayNotEmpty()
    @IsNumberString({}, { each: true })
    idsContratosDuplicados: string[];
}
