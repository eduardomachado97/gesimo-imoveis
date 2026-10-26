import { Module } from '@nestjs/common';
import { RecibosLocatarioController } from './controllers/recibos-locatario.controller';
import { RecibosLocatarioService } from './services/recibos-locatario.service';
import { ImoveisModule } from '../imoveis/imoveis.module';
import { ContratosModule } from '../contratos/contratos.module';
import { DespesasModule } from '../despesas/despesas.module';

//Recibo de Aluguel ENDEREÇADO AO LOCATÁRIO (comprova que ele quitou o aluguel do mês). Ver
//RecibosLocadorModule para o recibo endereçado ao locador — os dois compartilham só o leiaute visual
//(recibos-comum/pdf), nunca o cálculo nem os dados exibidos. Ao contrário do RecibosLocadorModule,
//não precisa de HttpModule: não há nenhuma chamada a outro microsserviço aqui (a "data de repasse" só
//existe do ponto de vista do locador).
@Module({
    imports: [ImoveisModule, ContratosModule, DespesasModule],
    controllers: [RecibosLocatarioController],
    providers: [RecibosLocatarioService],
})
export class RecibosLocatarioModule {}
